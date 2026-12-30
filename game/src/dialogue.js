import voiceURL from './voices.mp3?url'

// Five conversational sounds and two alarm calls, in seconds.
const cues = [
  [2.15, 2.85],
  [4.1, 4.95],
  [6.08, 6.72],
  [8.09, 9.42],
  [10.11, 10.71],
  [12.09, 12.68],
  [14.05, 14.6],
]

export function dialogue(ctx, output) {
  let bank
  const active = new Map()
  fetch(voiceURL)
    .then((r) => r.arrayBuffer())
    .then((b) => ctx.decodeAudioData(b))
    .then((audio) => {
      bank = audio
    })
    .catch(() => {})
  function stop(n, entry) {
    if (entry.source) {
      entry.gain.gain.setTargetAtTime(0, ctx.currentTime, 0.015)
      entry.source.stop(ctx.currentTime + 0.06)
    }
    active.delete(n)
  }
  return (actors, camera, paused) => {
    if (!bank) return
    for (const [n, entry] of active) {
      if (paused || !actors.includes(n) || n.phase !== 'idle' || n.intent?.voice !== entry.cue)
        stop(n, entry)
    }
    if (paused || ctx.state !== 'running') return
    for (const n of actors) {
      const cue = n.intent?.voice
      if (!cues[cue] || n.phase !== 'idle') continue
      const { x, y, z } = n.root.position
      const dx = x - camera.position.x,
        dz = z - camera.position.z
      const d = Math.hypot(dx, y + 1.55 - camera.position.y, dz)
      let entry = active.get(n)
      if (!entry) {
        const source = ctx.createBufferSource(),
          gain = ctx.createGain(),
          pan = ctx.createStereoPanner?.()
        source.buffer = bank
        source.playbackRate.value = 0.91 + (((n.id || 1) * 7) % 11) * 0.019
        source.connect(gain)
        if (pan) gain.connect(pan).connect(output)
        else gain.connect(output)
        gain.gain.value = 0
        entry = { source, gain, pan, cue }
        active.set(n, entry)
        source.onended = () => {
          source.disconnect()
          gain.disconnect()
          pan?.disconnect()
          entry.source = null
        }
        const [start, end] = cues[cue]
        source.start(0, start, end - start)
      }
      if (!entry.source) continue
      entry.gain.gain.setTargetAtTime(
        Math.max(0, 1 - d / 14) / (1 + d * d * 0.095),
        ctx.currentTime,
        0.025,
      )
      const yaw = camera.rotation.y
      entry.pan?.pan.setTargetAtTime(
        (0.8 * (dx * Math.cos(yaw) - dz * Math.sin(yaw))) / Math.max(0.5, d),
        ctx.currentTime,
        0.05,
      )
    }
  }
}
