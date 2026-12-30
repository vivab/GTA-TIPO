import { dialogue } from './dialogue.js'
import { MathUtils } from 'three'
import { $ } from './input.js'

// Browser audio starts on the first input gesture, including on iOS.
export function combatAudio() {
  let ctx, filter, master, report, voices
  function start() {
    const Audio = window.AudioContext || window.webkitAudioContext
    if (!Audio) return
    if (!ctx) {
      ctx = new Audio()
      filter = ctx.createBiquadFilter()
      filter.type = 'lowpass'
      master = ctx.createGain()
      filter.connect(master).connect(ctx.destination)
      filter.frequency.value = 15000
      voices = dialogue(ctx, filter)
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {})
  }
  window.addEventListener('pointerdown', start, { passive: true })
  // On touchscreens user activation can be granted only on release.
  window.addEventListener('pointerup', start, { passive: true })
  window.addEventListener('keydown', start)
  function tone(freq, end, gain, seconds, delay = 0) {
    if (!ctx || ctx.state !== 'running') return
    const t = ctx.currentTime + delay
    const source = ctx.createOscillator(),
      volume = ctx.createGain()
    source.frequency.setValueAtTime(freq, t)
    source.frequency.exponentialRampToValueAtTime(end, t + seconds)
    volume.gain.setValueAtTime(0.0001, t)
    volume.gain.exponentialRampToValueAtTime(gain, t + 0.008)
    volume.gain.exponentialRampToValueAtTime(0.0001, t + seconds)
    source.connect(volume).connect(filter)
    source.start(t)
    source.stop(t + seconds + 0.01)
  }
  return {
    voices(actors, camera, paused) {
      voices?.(actors, camera, paused)
    },
    whistle() {
      tone(1050, 1580, 0.07, 0.29)
    },
    shot() {
      if (!ctx || ctx.state !== 'running') return
      if (!report) {
        // A short broadband crack with a quieter, low-passed tail.
        report = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * 0.38), ctx.sampleRate)
        const samples = report.getChannelData(0)
        let low = 0
        for (let i = 0; i < samples.length; i++) {
          const t = i / ctx.sampleRate
          const noise = 2 * Math.random() - 1
          low += 0.16 * (noise - low)
          samples[i] = 0.32 * noise * Math.exp(-62 * t) + 0.64 * low * Math.exp(-15 * t)
        }
      }
      const source = ctx.createBufferSource()
      source.buffer = report
      source.playbackRate.value = 0.965 + 0.07 * Math.random()
      source.connect(filter)
      source.start()
      tone(154, 35, 0.23, 0.22)
    },
    impact(power) {
      tone(190, 46, 0.1 + 0.08 * power, 0.21)
      tone(485, 77, 0.048, 0.095)
    },
    pulse() {
      tone(112, 60, 0.18, 0.27)
      tone(89, 48, 0.12, 0.27, 0.19)
    },
    muffle(on) {
      if (!ctx) return
      filter.frequency.setTargetAtTime(on ? 164 : 15000, ctx.currentTime, 0.065)
      master.gain.setTargetAtTime(on ? 0.34 : 1, ctx.currentTime, 0.09)
    },
  }
}

export function recoveryView(player, camera, audio) {
  const panel = $('recovery'),
    bar = $('riseFill')
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
  let before = null,
    pulse = 0
  panel.onpointerdown = (e) => {
    if (player.health.dead) return
    e.preventDefault()
    player.hurry()
  }
  $('restartGame').onclick = () => location.reload()
  return (dt) => {
    const state = player.down,
      ko = state === 'ko',
      dead = state === 'dead'
    if (before !== state) {
      before = state
      panel.hidden = !state
      $('hud').hidden = !!state
      panel.classList.toggle('blackout', ko || dead)
      $('riseTitle').textContent = dead ? 'Вы погибли' : ko ? 'Нокаут' : 'Нокдаун'
      $('riseHelp').hidden = dead
      $('riseTrack').hidden = dead
      $('restartGame').hidden = !dead
      audio.muffle(ko || dead)
      pulse = 0
    }
    if (ko) {
      pulse -= dt
      if (pulse <= 0) {
        audio.pulse()
        pulse = 0.86 + 0.19 * player.progress
      }
    }
    if (state && !dead) bar.style.transform = 'scaleX(' + player.progress + ')'
    const { clock, flash, roll, rise } = player
    const tilt = (state ? 1 : MathUtils.smoothstep(rise, 0, 0.88)) * roll
    const shake = reduced ? 0 : Math.sin(clock * 31) * (0.034 * flash + (state ? 0.012 : 0))
    camera.rotation.z = MathUtils.damp(camera.rotation.z, tilt * (reduced ? 0.09 : 0.54) + shake, 17, dt)
    $('hitFlash').style.opacity = flash
  }
}
