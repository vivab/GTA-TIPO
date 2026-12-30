import { $ } from './input.js'

export const maxActors = 10
export function setupMenu(actors, player, act, setMode) {
  const menu = $('modes')
  const tabs = ['spawn', 'weapons', 'server']
  function select(key) {
    for (const name of tabs) {
      const tab = $(name)
      tab.setAttribute('aria-pressed', String(name === key))
      $(tab.getAttribute('aria-controls')).hidden = name !== key
    }
  }
  for (const key of tabs) $(key).onclick = () => select(key)
  $('menu').onclick = () => {
    $('population').textContent = actors.length + ' / ' + maxActors + ' NPC'
    select('spawn')
    menu.showModal()
  }
  $('dismiss').onclick = () => menu.close()
  $('cancelMode').onclick = () => $('off').click()
  for (const id of ['unarmed', 'knife', 'pistol'])
    $(id).onclick = () => {
      menu.close()
      act(id)
    }
  for (const id of ['immortal', 'freeze', 'flight']) {
    const option = $(id)
    option.checked = false
    option.onchange = () => setMode(id, option.checked)
  }
  const toggle = $('react')
  toggle.checked = localStorage.kineticReactions === 'on'
  function apply() {
    player.enabled = toggle.checked
    $('reactionInfo').textContent = player.enabled ? 'Вас могут атаковать' : 'Бой только между NPC'
    if (!player.enabled) {
      player.flash = 0
      player.recoil.setScalar(0)
      for (const n of actors) {
        n.alarm = n.soundTime = 0
        if (n.life?.playerThreat) {
          n.life.flight = n.life.rest = n.life.yieldTime = 0
          n.life.playerThreat = false
        }
        if (n.trail?.target === player) n.trail = null
        if (n.target === player) {
          n.target = n.enemy = n.attackPoint = null
          n.kick = null
          n.swingTime = 0
        }
      }
    }
  }
  toggle.onchange = () => {
    apply()
    localStorage.kineticReactions = player.enabled ? 'on' : 'off'
  }
  apply()
}
