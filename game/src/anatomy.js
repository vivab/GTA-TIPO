import { isHead } from './impact.js'

// The overlay uses native pixel coordinates of our frontal scan.
// Right-side paths are mirrored for the patient's left.
const scan = new URL('./radiograph.png', import.meta.url).href
const limbs = {
  arm: 'M294 324Q306 256 376 257L397 323L337 537L269 512Z',
  forearm: 'M269 512L337 537L246 711L197 693Z',
  hand: 'M197 693L246 711L271 866H108V739Z',
  thigh: 'M357 694L407 681L476 725L508 773L453 1031L353 1024L325 844Z',
  shin: 'M353 1024L453 1031L426 1357L361 1354L320 1120Z',
  foot: 'M361 1354L426 1357L444 1511H311Z',
}
const organs = {
  Мозг: 'M458 102Q431 44 485 25Q510 16 512 30Q524 13 551 31Q580 51 566 98Q536 90 511 103Q488 92 458 102Z',
  Лёгкие:
    'M493 311Q480 247 436 299C398 340 370 504 405 525L412 478Q420 419 486 426Q502 382 493 311Z M537 338C527 245 595 264 620 355Q652 465 615 520Q614 469 574 434L567 390Z',
  Сердце: 'M507 356Q514 327 541 332L555 353Q535 366 564 381Q590 405 570 444Q495 428 507 389Z',
  Печень: 'M409 531C402 438 442 410 554 447Q524 484 483 484Q444 497 409 531Z',
  Желудок: 'M552 438L573 442C654 510 538 553 495 511Q489 486 519 491Q575 491 552 438Z',
  Почки:
    'M474 532Q450 526 461 550C467 582 419 576 432 539C443 508 481 498 474 532Z M567 528Q585 520 580 548C574 583 622 577 607 534Q589 492 567 528Z',
  Кишечник: 'M426 574Q475 532 512 549Q567 525 608 581L596 668Q508 717 434 655Z',
}
const regions = {
  skull: 'M427 0H594V144L545 196H476L424 145Z',
  neck: 'M462 178L511 196L558 178L584 261H430Z',
  chest: 'M372 265Q512 255 650 265L630 438Q512 451 394 438Z',
  belly: 'M394 438Q512 451 630 438V615Q511 642 394 615Z',
  hip: 'M379 615Q511 642 646 615L656 684L548 784H476L368 684Z',
}
export function anatomy(n) {
  const { dead, fractures } = n.health
  const damage = {}
  for (const [key, r] of n.trauma.regions) {
    const id = isHead(r.zone) ? 'skull' : key
    damage[id] = (damage[id] || 0) + r.load
  }
  const color = (intensity) => {
    if (!intensity) return '#ffffff'
    const t = Math.min(1, intensity)
    return `rgb(${Math.round(255 - 62 * t)},${Math.round(149 - 133 * t)},${Math.round(153 - 114 * t)})`
  }
  // Multiply these tints with the greyscale plate to retain fine bone texture.
  function zone(id, d, amount, mirror = false) {
    const fracture = fractures.has(id)
    const shade = dead ? '#ab183f' : fracture ? '#a536ed' : color(amount)
    return `<path ${fracture ? 'data-fracture="' + id + '"' : ''} fill="${shade}" d="${d}" ${mirror ? 'transform="translate(1024 0) scale(-1 1)"' : ''}/>`
  }
  const paths = []
  for (const [part, d] of Object.entries(regions)) {
    const back = ['chest', 'belly'].includes(part) ? damage.back || 0 : 0
    paths.push(zone(part, d, ((damage[part] || 0) + back) / 34))
  }
  for (const [part, d] of Object.entries(limbs)) {
    for (const suffix of ['_l', '_r']) {
      const id = part + suffix
      paths.push(zone(id, d, damage[id] / 21, suffix === '_l'))
    }
  }
  for (const [name, d] of Object.entries(organs)) {
    // Leave the entire cranial region purple when the skull has fractured.
    if (name === 'Мозг' && fractures.has('skull')) continue
    const level = name === 'Кишечник' ? (damage.belly || 0) * 3 : n.health.organs[name]
    paths.push(zone(name, d, level / 100))
  }
  return `<svg role="img" aria-label="Состояние скелета и органов" viewBox="0 0 1024 1536" xmlns="http://www.w3.org/2000/svg" style="isolation:isolate">
 <rect width="1024" height="1536" fill="black"/>
 <image href="${scan}" width="1024" height="1536"/>
 <defs><filter id="edges" x="-4%" y="-4%" width="108%" height="108%"><feGaussianBlur stdDeviation="3.2"/></filter></defs>
 <g style="mix-blend-mode:multiply" filter="url(#edges)">
 <rect width="1024" height="1536" fill="${dead ? '#ab183f' : '#ffffff'}"/>
 ${paths.join('')}
 </g></svg>`
}
