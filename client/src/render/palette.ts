// Game palette. Keep in sync with shared/ui/base.css and the Blender scripts
// (assets-src/blender/*.py) so that UI, procedural and modelled assets match.

export const PALETTE = {
  sky: 0xc8cedf,
  skyLight: 0xe6e9f2,
  screedA: 0xb9b3a6,
  screedB: 0xb2ac9f,
  gridLine: 0x8f897d,
  wall: 0xe2ddd3,
  wallTop: 0xc9c3b6,
  rackBody: 0x3a3f4b,
  rackFront: 0x2b2f38,
  rackSlot: 0x4a5161,
  led: 0x2f5bea,
  ledOk: 0x2e9e62,
  ledWarn: 0xd9902b,
  groundLight: 0x8a8478,
  ledBad: 0xc8412f,
  fuseBox: 0x9aa0a8,
  fuseDoor: 0xb7bcc3,
  smoke: 0x8a8d94,
  heat: 0xffc49a,
  cage: 0x8f96a3,
  hallWall: 0xd9dde3,
} as const;
