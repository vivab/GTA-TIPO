export const $ = (s) => document.getElementById(s)
const icons = {
  focus: [
    'Приблизить лицо',
    'M9 3H4v5m11-5h5v5M4 16v5h5m11-5v5h-5M8 11a3.5 3.5 0 1 1 7 0 3.5 3.5 0 0 1-7 0m6 2 3 3',
  ],
  slow: ['Замедлить время', 'M20 12a8 8 0 1 1-16 0 8 8 0 0 1 16 0M12 8v4l3 2M10 1h4M18 5l2-2'],
  reset: ['Вернуть NPC', 'M3 11a9 9 0 1 1 2.4 7M3 5v6h6'],
  gear: [
    'Настройки',
    'M10 2h4l.7 2.5 2 .9 2.3-1.1 2.6 3.6-1.9 1.8v4.5l1.9 1.9-2.6 3.6-2.3-1.1-2 .9L14 22h-4l-.7-2.5-2-.9L5 19.7l-2.6-3.6 1.9-1.9V9.7L2.4 8 5 4.3l2.3 1.1 2-.9ZM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0',
  ],
  run: [
    'Бег',
    'M16 4a1.7 1.7 0 1 1-3.4 0 1.7 1.7 0 1 1 3.4 0M5 10l3-3h5l4 4h4m-8-4-3 7 5 2 1 6M10 14l-3 5H2',
  ],
  jump: [
    'Прыжок',
    'M14 7a1.6 1.6 0 1 1-3.2 0A1.6 1.6 0 0 1 14 7M4 13l4-3 5 1 4-4 1-5M13 11l-2 5-6-1-2 3M11 16l5 2 2 4',
  ],
  prone: ['Лечь на живот', 'M2 19h20M2 15h6l4-3 5 2 3 2h-6l-2-2M22 10a2 2 0 1 1-4 0 2 2 0 0 1 4 0'],
  duck: ['Присесть', 'M16 6a2 2 0 1 1-4 0 2 2 0 0 1 4 0M20 14l-5-1-4-4-5 6 8 1 2 5h4M6 15l5 5H3'],
  kick: [
    'Удар ногой',
    'M14 5a2 2 0 1 1-4 0 2 2 0 0 1 4 0 M3 11l4-3 5 1 4 3 5-2M11 9l-3 6-4 6m4-6 7 1 6-1',
  ],
  strike: [
    'Удар · удерживайте для сильного удара',
    'M4 12V8a2 2 0 0 1 4 0v3-6a2 2 0 0 1 4 0v6-6a2 2 0 0 1 4 0v6-4a2 2 0 0 1 4 0v8l-3 6H8l-5-7a2 2 0 0 1 2-3h7a2 2 0 0 1-2 4H8',
  ],
  use: [
    'Взаимодействовать',
    'M8 11a5.5 5.5 0 1 1 8 0M10 15V7a1.85 1.85 0 0 1 3.7 0v5l5 1a2.5 2.5 0 0 1 2 3l-1.4 6H10l-5-6a1.7 1.7 0 0 1 2.4-2.4L10 16',
  ],
  grab: [
    'Взять / отпустить',
    'M3 9V4h5m8 0h5v5M3 15v5h5m8 0h5v-5M7 9l5-3 5 3v6l-5 3-5-3zm0 0 5 3 5-3m-5 3v6',
  ],
  push: [
    'Толкнуть · удерживайте для сильного толчка',
    'M6.5 13.5v-8a1.7 1.7 0 0 1 3.4 0V11 3.7a1.7 1.7 0 0 1 3.4 0V11 4.8a1.7 1.7 0 0 1 3.4 0v7-4.5a1.7 1.7 0 0 1 3.4 0v7.9a7 7 0 0 1-7 7h-.6c-3.5 0-5.3-2-7.3-5l-2.5-4A1.7 1.7 0 0 1 5.3 11z',
  ],
}
export function flightIcons(on) {
  for (const [id, title, path] of [
    ['jump', 'Подняться', 'M12 21V3m-7 7 7-7 7 7M5 17l7-7 7 7'],
    ['duck', 'Снизиться', 'M12 3v18m-7-7 7 7 7-7M5 7l7 7 7-7'],
  ]) {
    const button = $(id)
    button.title = on ? title : icons[id][0]
    button.setAttribute('aria-label', button.title)
    button.querySelector('path').setAttribute('d', on ? path : icons[id][1])
  }
  $('actions').classList.toggle('flying', on)
  $('prone').hidden = on
}
export function controls(act, look) {
  const keys = {},
    stick = { x: 0, y: 0 }
  const map = {
    Space: 'jump',
    KeyC: 'duck',
    KeyX: 'prone',
    KeyQ: 'use',
    KeyE: 'grab',
    KeyF: 'push',
    KeyH: 'strike',
    KeyV: 'kick',
    KeyK: 'toggleKnife',
    KeyP: 'togglePistol',
    KeyM: 'menu',
    KeyZ: 'focus',
    KeyR: 'reset',
    KeyT: 'slow',
  }
  const charge = {},
    held = {}
  function press(id) {
    held[id] = true
    if (id === 'strike' && $('pistol').classList.contains('active')) return act(id)
    if (id === 'push' || id === 'strike') {
      charge[id] = performance.now()
      $(id).classList.add('active')
    } else act(id)
  }
  function release(id) {
    if (id) held[id] = false
    if (charge[id] != null) {
      $(id).classList.remove('active')
      act(id, performance.now() - charge[id])
      delete charge[id]
    }
  }
  for (const [id, [label, path]] of Object.entries(icons)) {
    const btn = document.createElement('button')
    btn.id = id
    btn.title = label
    btn.setAttribute('aria-label', label)
    btn.innerHTML =
      '<svg viewBox="0 0 24 24"><path d="' + path + '"/></svg>' + (id === 'slow' ? '<b>1×</b>' : '')
    $(
      ['gear', 'reset', 'slow', 'focus'].includes(id)
        ? 'top'
        : ['run', 'prone'].includes(id)
          ? 'move'
          : 'actions',
    ).append(btn)
    btn.onpointerdown = (e) => {
      e.preventDefault()
      btn.setPointerCapture(e.pointerId)
      press(id)
    }
    btn.onpointerup = () => release(id)
    btn.onpointercancel = () => {
      held[id] = false
      btn.classList.remove('active')
      delete charge[id]
    }
    btn.onclick = (e) => {
      if (e.detail === 0) {
        press(id)
        release(id)
      }
    }
  }

  window.onkeydown = (e) => {
    if (document.querySelector('dialog[open]')) return
    if (!$('recovery').hidden) {
      if (e.code === 'Space' && !e.repeat) act('recover')
      return
    }
    keys[e.code] = true
    if (!e.repeat && map[e.code]) press(map[e.code])
  }
  window.onkeyup = (e) => {
    keys[e.code] = false
    release(map[e.code])
  }
  window.onblur = () => {
    for (const k in keys) keys[k] = false
    for (const id in held) held[id] = false
    stick.x = stick.y = 0
    for (const id of Object.keys(charge)) {
      delete charge[id]
      $(id).classList.remove('active')
    }
    $('push').classList.remove('active')
  }
  window.oncontextmenu = (e) => e.preventDefault()
  function drag(el, move, end) {
    let id, x, y
    el.onpointerdown = (e) => {
      if (id != null) return
      el.setPointerCapture((id = e.pointerId))
      x = e.clientX
      y = e.clientY
      move(e, 0, 0)
    }
    el.onpointermove = (e) => {
      if (id !== e.pointerId) return
      move(e, e.clientX - x, e.clientY - y)
      x = e.clientX
      y = e.clientY
    }
    el.onlostpointercapture = () => {
      id = null
      end?.()
    }
  }
  drag(
    $('stick'),
    (e) => {
      const { x, y, width: w } = $('stick').getBoundingClientRect()
      const dx = e.clientX - x - w / 2,
        dy = e.clientY - y - w / 2,
        d = Math.max(Math.hypot(dx, dy), w * 0.32)
      stick.x = dx / d
      stick.y = dy / d
      $('knob').style.transform = 'translate(' + stick.x * w * 0.27 + 'px,' + stick.y * w * 0.27 + 'px)'
    },
    () => {
      stick.x = stick.y = 0
      $('knob').style.transform = ''
    },
  )
  let tap
  drag($('view'), (e, x, y) => {
    if (e.type === 'pointerdown') tap = { x: e.clientX, y: e.clientY, start: performance.now() }
    else if (tap && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) > 6) tap = null
    if (!tap) look(x, y)
  })
  $('view').onpointercancel = () => {
    tap = null
  }
  $('view').onpointerup = (e) => {
    if (tap && performance.now() - tap.start < 310)
      act('strike', 0, { x: (2 * e.clientX) / innerWidth - 1, y: 1 - (2 * e.clientY) / innerHeight })
    tap = null
  }
  $('close').onclick = () => $('settings').close()
  return { keys, stick, held }
}
