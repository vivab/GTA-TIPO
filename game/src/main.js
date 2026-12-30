import { combatAudio, recoveryView } from './recovery.js'
import { playerKick } from './kick.js'
import { live } from './life.js'
import { TimeStop } from './time-stop.js'
import { setupMenu, maxActors } from './menu.js'
import { PlayerTarget, planCrowd } from './encounter.js'
import { sidearm } from './pistol.js'
import { kitchenKnife } from './knife.js'
import { PlayerMotion } from './movement.js'
import { defend } from './defense.js'
import { copyRig, fight, scanner } from './actors.js'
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
import { dress } from './wardrobe.js'
import { makeRoom, ground, bounds } from './room.js'
import { controls, $, flightIcons } from './input.js'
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
    camera = new T.PerspectiveCamera(51, 1, 0.034, 160)
  scene.background = new T.Color(0xe4f0ff)
  scene.fog = new T.FogExp2(0xe0ebfa, 0.032)
  camera.position.set(0, 1.47, 2.77)
  camera.rotation.order = 'YXZ'
  camera.rotation.x = -0.181
  const [gltf] = await Promise.all([new GLTFLoader().loadAsync('./actor.glb'), R.init()])
  const world = new R.World({ x: 0, y: -9.81, z: 0 })
  const step = 1 / 60
  world.timestep = step
  world.numSolverIterations = 8
  const { props, sun, supports, grass } = makeRoom(scene, world, R)
  const motion = new PlayerMotion(R, props, supports)
  let npc = new Person(scene, copyRig(gltf.scene, false), world, R, props, supports)
  dress(npc.root, 0, false, false)
  scene.add(camera)
  const blood = new Drops(scene, npc)
  const kick = playerKick(npc.root, camera)
  const fist = makeFist(npc.root, camera)
  const knife = kitchenKnife(camera, fist.makeHand())
  const pistol = sidearm(camera, fist.makeHand('pistol'))
  function equip(id = 'unarmed') {
    pending = null
    fist.reset()
    knife.equip(id === 'knife')
    pistol.equip(id === 'pistol')
    for (const name of ['unarmed', 'knife', 'pistol']) {
      $(name).classList.toggle('active', name === id)
      $(name).setAttribute('aria-pressed', String(name === id))
    }
    const button = $('strike')
    button.title = { unarmed: 'Удар кулаком', knife: 'Удар ножом', pistol: 'Выстрел' }[id]
    button.setAttribute('aria-label', button.title)
    button.querySelector('path').setAttribute('d', $(id).querySelector('path').getAttribute('d'))
  }
  const actors = [npc],
    tool = scanner(camera)
  fist.grip(tool)
  npc.blood = blood
  npc.id = 1
  let aimed = null,
    mode = null
  const player = new PlayerTarget(camera.position)
  const time = new TimeStop()
  const atLimit = () => actors.length >= maxActors
  $('clearRoom').onclick = () => location.reload()
  for (const key of ['peace', 'friend', 'enemy', 'off'])
    $(key).onclick = () => {
      if (key !== 'off' && atLimit()) {
        $('modes').close()
        message('Лимит ' + maxActors + ' NPC')
        return
      }
      mode = key === 'off' ? null : key
      focusOn(false)
      tool.visible = !!mode
      if (mode) equip()
      if (mode && carry.held) {
        carry.grab(null)
        $('grab').classList.remove('active')
      }
      $('cancelMode').hidden = !mode
      $('cancelMode').textContent = mode
        ? { peace: 'Обычный', friend: 'Дружелюбный', enemy: 'Агрессор' }[mode] + ' ×'
        : ''
      $('modes').close()
      if (mode) message('Коснитесь травы')
    }
  function spawn(dir) {
    if (atLimit()) return message('Лимит ' + maxActors + ' NPC')
    const ray = new R.Ray(camera.position, dir)
    const result = world.castRay(ray, 32, true)
    if (!result) return message('Наведите на траву')
    const hit = new V().copy(ray.pointAt(result.timeOfImpact))
    const p = new V()
    const [left, right, back, front] = bounds
    const space = new R.Capsule(0.58, 0.255)
    // Search outwards from the tap. Leave room for both feet and the shoulders.
    function free(x, z) {
      x = clamp(x, left + 0.46, right - 0.46)
      z = clamp(z, back + 0.46, front - 0.46)
      if (Math.hypot(x - camera.position.x, z - camera.position.z) < 0.62) return false
      const y = ground(x, z)
      if (Math.abs(y - hit.y) > 0.86) return false
      // New colliders have not entered Rapier's spatial index during time stop.
      if (
        actors.some(
          (n) => n.phase !== 'fall' && Math.hypot(n.root.position.x - x, n.root.position.z - z) < 0.59,
        )
      )
        return false
      p.set(x, y + 0.94, z)
      if (world.intersectionWithShape(p, new T.Quaternion(), space)) return false
      p.y = y
      return true
    }
    let found = free(hit.x, hit.z)
    for (let i = 1; i <= 4 && !found; i++) {
      for (let j = 0; j < 12 && !found; j++) {
        const angle = (j * Math.PI) / 6
        found = free(hit.x + 0.24 * i * Math.cos(angle), hit.z + 0.24 * i * Math.sin(angle))
      }
    }
    if (!found) return message('Здесь недостаточно места для NPC')
    const n = new Person(
      scene,
      copyRig(gltf.scene, mode === 'enemy', mode === 'friend'),
      world,
      R,
      props,
      supports,
    )
    n.home = p
    n.hostile = mode === 'enemy'
    n.friendly = mode === 'friend'
    n.id = actors.length + 1
    dress(n.root, n.id - 1, n.hostile, n.friendly)
    n.reset()
    n.blood = new Drops(scene, n)
    n.onImpact = impact(n)
    actors.push(n)
    if (!$('repeatSpawn').checked || atLimit()) $('off').click()
    message('Создан NPC №' + n.id + ' · ' + actors.length + ' / ' + maxActors)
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
    grass.geometry.setDrawRange(
      0,
      quality.value === 'low' ? 54000 : quality.value === 'medium' ? 126000 : 216000,
    )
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
    notice = 0
  let landing = false,
    liftTime = 0,
    liftSign = 0
  function syncClock() {
    const btn = $('slow')
    btn.lastChild.textContent = time.frozen ? '0×' : slow ? '¼×' : '1×'
    btn.classList.toggle('stopped', time.frozen)
    btn.classList.toggle('active', slow || time.frozen)
    btn.title = time.frozen ? 'Возобновить время' : slow ? 'Обычная скорость' : 'Замедлить время'
    btn.setAttribute('aria-label', btn.title)
  }
  function setMode(id, on) {
    if (id === 'immortal') {
      player.immortal = on
      $('shield').toggleAttribute('hidden', !on)
      if (on) {
        player.flash = 0
        player.recoil.setScalar(0)
      }
    } else if (id === 'freeze') {
      time.set(on)
      $('freeze').checked = on
      syncClock()
    } else if (id === 'flight') {
      player.flying = on
      player.prone = duck = false
      landing = !on && base > ground(camera.position.x, camera.position.z)
      vy = 0
      liftTime = on ? 0.19 : 0
      liftSign = 1
      flightIcons(on)
      for (const k of ['duck', 'prone']) $(k).classList.remove('active')
      $('prone').title = 'Лечь на живот'
      $('prone').setAttribute('aria-label', 'Лечь на живот')
    }
  }
  const audio = combatAudio()
  const showRecovery = recoveryView(player, camera, audio)
  player.onHit = (power) => {
    audio.impact(power)
    if (!player.down) return
    if (player.flying) {
      $('flight').checked = false
      setMode('flight', false)
    }
    focusOn(false)
    if (mode) $('off').click()
    if (carry.held) carry.grab(null)
    pending = null
    fist.reset()
    velocity.setScalar(0)
    duck = run = false
    for (const id of ['duck', 'run', 'grab', 'prone']) $(id).classList.remove('active')
    $('prone').title = 'Лечь на живот'
    $('prone').setAttribute('aria-label', 'Лечь на живот')
  }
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
  function strike(power, screen) {
    if (kick.active || pending || time.cooldown > 0) return
    camera.updateMatrixWorld(true)
    const dir = screen
      ? new V(screen.x, screen.y, 0.5).unproject(camera).sub(camera.position).normalize()
      : direction()
    if (mode) return spawn(dir)
    if (carry.held && !carry.actor) {
      carry.swing(power, dir)
      return
    }
    if (pistol.equipped) {
      if (!pistol.fire()) return
      audio.shot()
      const origin = camera.position.clone()
      for (const listener of actors) {
        if (!player.enabled || listener.root.position.distanceTo(origin) >= 12) continue
        time.affect(listener, () => {
          if (!player.enabled) return
          listener.hear(origin)
          listener.alarm = 3
          if (listener.hostile)
            listener.trail = { target: player, point: origin.clone(), until: listener.t + 5.8 }
        })
      }
    }
    const range = pistol.equipped ? 60 : 4.5
    const weapon = knife.equipped ? knife : fist
    let hit, who
    const ray = new T.Ray(camera.position, dir)
    for (const n of actors) {
      if (n.bounds.distanceToPoint(camera.position) > range || !ray.intersectsBox(n.bounds)) continue
      const h = pick(n.root, camera.position, dir, hit?.distance ?? range)
      if (h) {
        who = n
        hit = h
      }
    }

    const shot = pistol.equipped
    if (shot && !hit) return message('Промах')
    if (!shot && !time.frozen && who?.trauma.wait > 0) return
    if (!shot && (!hit || hit.distance > 1.8)) {
      weapon.swing(dir, power, !!carry.actor)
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
      (col) => !who.sections.owns(col) && !who.body.parts.some((p) => p.col.handle === col.handle),
    )
    if (obstruction) {
      if (!shot) weapon.swing(dir, power, !!carry.actor)
      message('Путь закрыт')
      return
    }
    if (shot) {
      npc = who
      hit.weapon = 'pistol'
      if (time.frozen) message('Выстрел после запуска времени')
      // Gate the weapon itself, independently of other impacts on this NPC.
      time.affect(who, () => {
        who.trauma.wait = 0
        who.strike(hit, dir, 1)
      })
      return
    }
    const side = weapon.swing(dir, power, !!carry.actor)
    npc = who
    const local = who.b[hit.bone].worldToLocal(hit.world.clone())
    pending = {
      knife: knife.equipped,
      who,
      hit,
      local,
      side,
      dir,
      power: power * player.state.strength,
      ticks: 6 + Math.round(power * 2),
    }
  }
  function contactStrike() {
    const { who, hit, local, side, dir, power, knife: sharp } = pending
    pending = null
    // Re-test the moving target at contact. A raised forearm can now block mid-swing.
    const point = who.b[hit.bone].localToWorld(local)
    if (point.distanceTo(hit.world) > 0.32) return message('Промах')
    const line = point.sub(camera.position).normalize()
    const touch = pick(who.root, camera.position, line, 1.83)
    if (!touch) return message('Промах')
    const obstacle = world.castRay(
      new R.Ray(camera.position, line),
      touch.distance,
      true,
      undefined,
      undefined,
      undefined,
      undefined,
      (c) => !who.sections.owns(c) && !who.body.parts.some((p) => p.col.handle === c.handle),
    )
    if (obstacle) return message('Путь закрыт')
    if (sharp) touch.weapon = 'knife'
    const lateral = new V(-side, 0, 0).applyQuaternion(camera.quaternion)
    dir.addScaledVector(lateral, 0.08 + power * 0.22).normalize()
    const paused = time.frozen
    if (paused) {
      time.cooldown = sharp ? 0.4 : 0.255
      message('Удар после запуска времени')
    }
    time.affect(who, () => {
      if (paused) who.trauma.wait = 0
      who.strike(touch, dir, power)
    })
  }
  function impact(npc) {
    return (result) => {
      if (npc.root.position.distanceTo(camera.position) < 6) audio.impact(result.charge * 0.65)
      const row = document.createElement('li')
      row.textContent = [
        actors.length > 1 ? '№' + npc.id : '',
        result.weapon === 'kick'
          ? 'Удар ногой'
          : result.weapon === 'pistol'
            ? 'Пистолет'
            : result.sharp
              ? 'Кухонный нож'
              : propNames[result.source],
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
      label.textContent =
        result.weapon === 'kick'
          ? 'Нога · ' + result.label
          : result.weapon === 'pistol'
            ? 'Пистолет · ' + result.label
            : result.sharp
              ? 'Нож · ' + result.label
              : result.source
                ? propNames[result.source] + ' · ' + result.label
                : result.label
      $('result').replaceChildren(label, document.createTextNode(result.event))
      resultUntil = performance.now() + 2300
      notice = 0
      $('hint').textContent = ''
    }
  }
  npc.onImpact = impact(npc)
  function act(id, duration = 0, screen = null) {
    if (player.down) {
      if (id === 'recover') player.hurry()
      return
    }
    if (kick.active && ['push', 'jump', 'prone', 'duck', 'grab'].includes(id)) return
    if (player.rise && ['kick', 'strike', 'push', 'grab', 'jump', 'prone', 'duck'].includes(id)) return
    if (player.flying && ['jump', 'duck', 'prone'].includes(id)) {
      if (id !== 'prone') {
        liftSign = id === 'jump' ? 1 : -1
        liftTime = 0.13
      }
      return
    }
    const t = target(),
      dir = direction()
    switch (id) {
      case 'focus':
        if (mode) $('off').click()
        if (!focus && aimed) npc = aimed
        focusOn(!focus)
        break
      case 'kick':
        if (mode || duck || player.prone || player.flying || carry.held || Math.abs(vy) > 0.01)
          return message('Для удара ногой встаньте на землю и освободите руки')
        if (!pending && !kick.active && !time.cooldown) {
          if (!kick.start(player)) return message('Недостаточно сил для удара')
          focusOn(false)
          fist.reset()
        }
        break
      case 'strike':
        strike(clamp(duration / 620, 0, 1), screen)
        break
      case 'menu':
        $('menu').click()
        break
      case 'pistol':
      case 'togglePistol':
      case 'toggleKnife':
      case 'unarmed':
      case 'knife':
        if (mode) $('off').click()
        if (carry.held) carry.grab(null)
        equip(
          id === 'toggleKnife'
            ? knife.equipped
              ? 'unarmed'
              : 'knife'
            : id === 'togglePistol'
              ? pistol.equipped
                ? 'unarmed'
                : 'pistol'
              : id,
        )
        message(
          pistol.equipped
            ? 'Пистолет · нажмите для выстрела'
            : knife.equipped
              ? 'Кухонный нож · нажмите кнопку удара'
              : 'Кулаки',
        )
        break
      case 'gear':
        $('settings').showModal()
        break
      case 'slow':
        if (time.frozen) setMode('freeze', false)
        else {
          slow = !slow
          syncClock()
        }
        break
      case 'reset':
        if (carry.actor || carry.held?.detached) carry.grab(null)
        npc = aimed || npc
        time.cancel(npc)
        kick.reset()
        npc.reset()
        if (knife.equipped) knife.equip(true)
        fist.reset()
        pending = null
        $('history').replaceChildren()
        $('result').textContent = ''
        $('condition').textContent = ''
        aimFace()
        message('NPC восстановлен')
        break
      case 'run':
        if (!player.prone) run = !run
        break
      case 'duck':
        duck = !duck
        player.prone = false
        break
      case 'prone':
        if (vy > 0 || base > ground(camera.position.x, camera.position.z) + 0.02) break
        player.prone = !player.prone
        duck = run = false
        break
      case 'jump':
        if (player.prone) {
          player.prone = false
          break
        }
        if (base <= ground(camera.position.x, camera.position.z) + 0.01 && vy <= 0) vy = 4.35
        break
      case 'use':
        if (t?.size)
          time.affect(t, () => t.body.applyImpulse(dir.multiplyScalar(t.body.mass() * 1.25), true))
        else {
          audio.whistle()
          const listener = npc,
            source = camera.position.clone()
          if (player.enabled)
            time.affect(listener, () => {
              if (player.enabled) listener.hear(source)
            })
          message('Свист')
        }
        break
      case 'grab': {
        if (time.frozen && !carry.held) return message('Захват доступен после запуска времени')
        if (knife.equipped || pistol.equipped) equip()
        if (mode) $('off').click()
        const ray = new R.Ray(camera.position, dir)
        const h = world.castRay(ray, 3.65, true)
        const part = [...props, ...actors.flatMap((n) => n.body.parts)].find(
          (x) => x.col.handle === h?.collider.handle,
        )
        const selected = part || (!h ? t : null)
        const owner = !selected?.detached && actors.find((n) => n.body.parts.includes(selected))
        carry.grab(selected, owner)
        if (carry.actor) {
          npc = carry.actor
          focusOn(false)
        }
        break
      }
      case 'push': {
        const power = 0.69 + clamp(duration / 620, 0, 1) * 1.84
        if (carry.actor) {
          const actor = carry.actor,
            link = carry.held
          carry.grab(null)
          time.affect(actor, () => actor.push(dir, Math.min(1.45, power), link.name))
        } else if (carry.held) {
          carry.launch(3 + power * 3)
        } else if (t?.size || t?.detached) {
          time.affect(t, () => t.body.setLinvel(dir.multiplyScalar(3 + power * 3), true))
        } else if (t) {
          npc = actors.find((n) => n.body.parts.includes(t)) || npc
          const who = npc
          time.affect(who, () => who.push(dir, power, t.name))
          if (time.frozen) message('Толчок после запуска времени')
          else if (npc.phase === 'stumble') message('Удерживайте для сильного толчка')
        } else message('Подойдите ближе и наведите прицел')
        break
      }
    }
    $('prone').title = player.prone ? 'Встать' : 'Лечь на живот'
    $('prone').setAttribute('aria-label', $('prone').title)
    for (const [id, value] of Object.entries({
      prone: player.prone,
      duck,
      run,
      slow: slow || time.frozen,
      grab: carry.held,
    }))
      $(id).classList.toggle('active', !!value)
  }
  const { keys, stick, held } = controls(act, (dx, dy) => {
    if (player.down) return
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
  const fistPath = $('strike').querySelector('path').getAttribute('d')
  $('unarmed').querySelector('path').setAttribute('d', fistPath)
  setupMenu(actors, player, act, setMode)
  function update() {
    const dt = step,
      c = camera.position
    player.step(dt)
    time.step(dt)
    const low = player.down || player.prone
    const input = new V(stick.x + +!!keys.KeyD - +!!keys.KeyA, 0, stick.y + +!!keys.KeyS - +!!keys.KeyW)
    input
      .clampLength(0, 1)
      .applyAxisAngle(new V(0, 1, 0), camera.rotation.y)
      .multiplyScalar(
        player.down || player.rise
          ? 0
          : player.flying
            ? run || keys.ShiftLeft
              ? 7
              : 4
            : player.prone
              ? 0.53
              : duck
                ? 1.41
                : run || keys.ShiftLeft
                  ? 5
                  : 2.55,
      )
    velocity.lerp(input, 0.21)
    const next = motion.step(
      c,
      velocity.clone().add(player.recoil),
      actors,
      carry.held,
      duck,
      dt,
      low,
      player.flying || landing ? base : null,
    )
    c.x = next.x
    c.z = next.z
    const floor = ground(c.x, c.z)
    if (player.flying) {
      const up = held.jump,
        down = held.duck
      const lift = up || down ? Number(!!up) - Number(!!down) : liftTime > 0 ? liftSign : 0
      liftTime = Math.max(0, liftTime - dt)
      vy = T.MathUtils.damp(vy, lift * 3.4, 14, dt)
      base = motion.altitude(c, base, vy * dt, actors, carry.held)
    } else {
      vy -= 9.81 * dt
      const prev = base
      base = landing ? motion.altitude(c, base, vy * dt, actors, carry.held) : base + vy * dt
      if (landing && base >= prev && vy < 0) vy = 0
      if (base <= floor) {
        base = floor
        vy = 0
        landing = false
      }
    }
    const height = low
      ? 0.235
      : duck
        ? 0.94
        : 1.47 - 1.235 * T.MathUtils.smoothstep(player.rise, 0, 0.88)
    c.y = T.MathUtils.damp(c.y, base + height + motion.bob, low ? 7 : 19, dt)
    const kicked = kick.tick(dt, actors, player, time, message)
    if (kicked) npc = kicked
    $('kick').classList.toggle('active', kick.active)
    if (!time.frozen) carry.update(dt)
    if (pending && --pending.ticks === 0) contactStrike()
    if (!time.frozen) {
      planCrowd(actors, player)
      for (const n of actors) if (n.hostile) fight(n, actors, dt, player)
      for (const n of actors) if (!n.hostile) fight(n, actors, dt, player)
      player.aimedAt = player.enabled && pistol.equipped && !mode && !player.down ? aimed : null
      live(actors, player, dt)
      for (const n of actors) {
        defend(n, actors, dt, player)
        n.tick(dt, c, player.enabled)
      }
      world.step()
      for (const n of actors) {
        n.sync()
        n.blood.tick(dt)
      }
    }
    const rayHit = world.castRay(new R.Ray(c, direction()), 12, true)
    aimed = actors.find((n) => n.body.parts.some((p) => p.col.handle === rayHit?.collider.handle))
    if (aimed && !focus) npc = aimed
    aimFace()
    fist.tick(dt)
    knife.tick(dt)
    pistol.tick(dt, !!player.down || kick.active)
    showRecovery(dt)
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
  let then = performance.now(),
    frames = 0,
    since = then,
    acc = 0
  const frustum = new T.Frustum(),
    projection = new T.Matrix4(),
    padded = new T.Box3()
  function frame(now) {
    const elapsed = Math.min(0.1, (now - then) / 1000)
    then = now
    if (!document.querySelector('dialog[open]')) acc += elapsed * (slow && !time.frozen ? 0.25 : 1)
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
    }
    if (actors.length > 4) {
      camera.updateMatrixWorld()
      frustum.setFromProjectionMatrix(
        projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
      )
      for (const actor of actors)
        actor.root.visible = frustum.intersectsBox(padded.copy(actor.bounds).expandByScalar(1.1))
    }
    const sx = Math.round(camera.position.x),
      sz = Math.round(camera.position.z)
    sun.target.position.set(sx, 0, sz)
    sun.position.set(sx - 8, 12, sz + 5)
    renderer.render(scene, camera)
    audio.voices(actors, camera, time.frozen || !!document.querySelector('dialog[open]'))
    requestAnimationFrame(frame)
  }
  if (import.meta.env.DEV)
    window.lab = {
      audio,
      actors,
      blood,
      scene,
      npc,
      world,
      props,
      carry,
      knife,
      kick,
      pistol,
      player,
      time,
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
