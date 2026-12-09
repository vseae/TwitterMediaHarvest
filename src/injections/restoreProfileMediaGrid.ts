/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 */
const bootstrapKey = '__INITIAL_STATE__'
const mediaFlags = [
  'responsive_web_profile_redesign_enabled',
  'rweb_media_carousel_enabled',
] as const

type FlagConfig = Partial<
  Record<(typeof mediaFlags)[number], { value: unknown }>
>
type BootstrapState = {
  featureSwitch?: {
    defaultConfig?: FlagConfig
    user?: { config?: FlagConfig }
  }
}

function restoreMediaFlags(state: unknown) {
  if (!state || typeof state !== 'object') return
  const { featureSwitch } = state as BootstrapState
  for (const config of [
    featureSwitch?.defaultConfig,
    featureSwitch?.user?.config,
  ]) {
    for (const name of mediaFlags) {
      const flag = config?.[name]
      if (flag?.value === true) Reflect.set(flag, 'value', false)
    }
  }
}

export function restoreProfileMediaGrid(page: object) {
  const existing = Object.getOwnPropertyDescriptor(page, bootstrapKey)
  if (existing && !('value' in existing)) return

  let state: unknown = existing?.value
  restoreMediaFlags(state)
  if (existing && (!existing.configurable || !existing.writable)) return

  // X reads this object before rendering and deletes the property afterward.
  Reflect.defineProperty(page, bootstrapKey, {
    configurable: true,
    enumerable: existing?.enumerable ?? true,
    get: () => state,
    set(value: unknown) {
      restoreMediaFlags(value)
      state = value
    },
  })
}
