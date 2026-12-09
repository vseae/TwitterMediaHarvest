import { restoreProfileMediaGrid } from './restoreProfileMediaGrid'

const profileRedesign = 'responsive_web_profile_redesign_enabled'
const mediaCarousel = 'rweb_media_carousel_enabled'
const newFeatures = () => ({
  [profileRedesign]: { value: true },
  [mediaCarousel]: { value: true },
  other_feature: { value: true },
})
const makeState = () => ({
  featureSwitch: {
    defaultConfig: newFeatures(),
    user: { config: newFeatures() },
  },
})

test.each(['before', 'after'])(
  'disables both native flags in the default and account configs %s bootstrap assignment',
  timing => {
    const host: { __INITIAL_STATE__?: ReturnType<typeof makeState> } = {}
    const state = makeState()
    if (timing === 'before') host.__INITIAL_STATE__ = state
    restoreProfileMediaGrid(host)
    if (timing === 'after') host.__INITIAL_STATE__ = state

    expect(host.__INITIAL_STATE__).toBe(state)
    for (const config of [
      state.featureSwitch.defaultConfig,
      state.featureSwitch.user.config,
    ]) {
      expect(config[profileRedesign].value).toBe(false)
      expect(config[mediaCarousel].value).toBe(false)
      expect(config.other_feature.value).toBe(true)
    }
    delete host.__INITIAL_STATE__
    expect(host).not.toHaveProperty('__INITIAL_STATE__')
  }
)

test('passes through state without the old flags and preserves frozen flags', () => {
  const host: { __INITIAL_STATE__?: object } = {}
  restoreProfileMediaGrid(host)
  const otherFrontend = { routeData: {} }
  host.__INITIAL_STATE__ = otherFrontend
  expect(host.__INITIAL_STATE__).toBe(otherFrontend)
  expect(otherFrontend).not.toHaveProperty('featureSwitch')

  const frozenFlag = Object.freeze({ value: true })
  const defaultConfig = { [profileRedesign]: frozenFlag }
  host.__INITIAL_STATE__ = { featureSwitch: { defaultConfig } }
  expect(host.__INITIAL_STATE__).toEqual({ featureSwitch: { defaultConfig } })
  expect(defaultConfig[profileRedesign].value).toBe(true)
})

test('preserves an existing browser accessor', () => {
  const host = {}
  const get = jest.fn()
  const set = jest.fn()
  Object.defineProperty(host, '__INITIAL_STATE__', {
    configurable: true,
    get,
    set,
  })
  restoreProfileMediaGrid(host)
  expect(
    Object.getOwnPropertyDescriptor(host, '__INITIAL_STATE__')
  ).toMatchObject({
    get,
    set,
  })
})
