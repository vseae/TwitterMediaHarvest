import { downloadHistoryChangeKey } from '#libs/downloadHistoryChanges'
import { createStatsStore } from './StatsStore'
import { storage } from 'webextension-polyfill'

describe('unit test for StatsStore', () => {
  const getCount = jest.fn()
  let store: ReturnType<typeof createStatsStore>

  const lastStorageListener = () =>
    jest.mocked(storage.onChanged.addListener).mock.lastCall![0]

  beforeEach(() => {
    getCount.mockClear().mockResolvedValue(10)
    store = createStatsStore({ getCount })
    jest.mocked(storage.onChanged.addListener).mockClear()
    jest.mocked(storage.onChanged.removeListener).mockClear()
  })

  it('can get snapshot', () => {
    expect(store.getSnapShot()).toBe(0)
  })

  it('can subscribe', async () => {
    const mockOnChange = jest.fn()
    const unsubscribe = store.subscribe(mockOnChange)
    await store.triggerChange()
    expect(mockOnChange).toHaveBeenCalled()
    unsubscribe()
  })

  it('should load stats and listen to storage on first subscription', async () => {
    const onChange = jest.fn()
    const unsubscribe = store.subscribe(onChange)

    expect(storage.onChanged.addListener).toHaveBeenCalledTimes(1)
    expect(getCount).toHaveBeenCalledTimes(1)
    await new Promise(resolve => setTimeout(resolve))
    expect(onChange).toHaveBeenCalled()

    unsubscribe()
  })

  it('should listen to storage only once for multiple subscribers', () => {
    const unsubscribeA = store.subscribe(jest.fn())
    const unsubscribeB = store.subscribe(jest.fn())

    expect(storage.onChanged.addListener).toHaveBeenCalledTimes(1)

    unsubscribeA()
    expect(storage.onChanged.removeListener).not.toHaveBeenCalled()

    unsubscribeB()
    expect(storage.onChanged.removeListener).toHaveBeenCalledWith(
      lastStorageListener()
    )
  })

  it('should not share state between stores', async () => {
    const other = createStatsStore({ getCount: async () => 99 })

    await other.triggerChange()
    await store.triggerChange()

    expect(other.getSnapShot()).toBe(99)
    expect(store.getSnapShot()).toBe(10)
  })

  it.each([
    {
      name: 'download history',
      key: downloadHistoryChangeKey,
      refreshes: true,
    },
    { name: 'unrelated key', key: 'someOtherKey', refreshes: false },
  ])(
    'should refresh on storage change of $name: $refreshes',
    ({ key, refreshes }) => {
      const unsubscribe = store.subscribe(jest.fn())
      getCount.mockClear()

      lastStorageListener()({ [key]: { newValue: 1, oldValue: 0 } }, 'local')

      expect(getCount).toHaveBeenCalledTimes(refreshes ? 1 : 0)
      unsubscribe()
    }
  )
})
