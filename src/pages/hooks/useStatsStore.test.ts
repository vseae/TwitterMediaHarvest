/**
 * @jest-environment jsdom
 */
import { createStatsStore } from '#pages/stores/StatsStore'
import useStatsStore from './useStatsStore'
import { act, renderHook } from '@testing-library/react'

describe('unit test for useStatsStore hook', () => {
  it('can update stats when the store is change', async () => {
    const getCount = jest.fn().mockResolvedValue(0)
    const statsStore = createStatsStore({ getCount })

    const { result } = renderHook(() => useStatsStore(statsStore))
    expect(result.current).toBe(0)

    getCount.mockResolvedValue(10)

    await act(statsStore.triggerChange)

    expect(result.current).toBe(10)
  })
})
