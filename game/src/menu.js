import { $ } from './input.js'

export function setupMenu(actors, player, act) {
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
    $('population').textContent = actors.length + ' / 4 NPC'
    select('spawn')
    menu.showModal()
  }
  $('dismiss').onclick = () => menu.close()
  $('cancelMode').onclick = () => $('off').click()
  for (const id of ['unarmed', 'knife'])
    $(id).onclick = () => {
      menu.close()
      act(id)
    }
  const toggle = $('react')
  toggle.checked = localStorage.kineticReactions === 'on'
  function apply() {
    player.enabled = toggle.checked
    $('reactionInfo').textContent = player.enabled
      ? 'Агрессоры могут атаковать вас. Дружелюбные NPC в зелёном в первую очередь защищают вас.'
      : 'NPC сражаются только между собой. Вы можете наблюдать за ними и взаимодействовать с предметами.'
    if (!player.enabled) {
      player.flash = 0
      player.recoil.setScalar(0)
      for (const n of actors) {
        n.soundTime = 0
        if (n.target === player) {
          n.target = n.enemy = n.attackPoint = null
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
