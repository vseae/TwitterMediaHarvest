/**
 * @jest-environment jsdom
 */
import { IDBDownloadHistoryRepository } from '#infra/repositories/IDBDownloadHistory'
import { IDBPortableDownloadHistoryRepository } from '#infra/repositories/IDBPortableDownloadHistory'
import { downloadIDB } from '#libs/idb/download/db'
import { MockDownloadHistoryRepository } from '#mocks/repositories/downloadHistory'
import { MockFeatureSettingsRepository } from '#mocks/repositories/fetureSettings'
import { emitStorageChange } from '#mocks/storageOnChanged'
import Links, { UtmContent, UtmSource, withUtm } from '#pages/links'
import { toSuccessResult } from '#utils/result'
import { generateDownloadHistory } from '#utils/test/downloadHistory'
import Popup from './Popup'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import 'core-js/stable/structured-clone'
import React from 'react'
import { runtime, storage, tabs } from 'webextension-polyfill'

describe('unit test for Popup app component', () => {
  const mockFeatureSettingsRepo = new MockFeatureSettingsRepository()

  afterAll(() => {
    jest.resetAllMocks()
    jest.restoreAllMocks()
  })

  it('can render properly', async () => {
    const downloadHistoryRepo = new MockDownloadHistoryRepository()
    jest
      .spyOn(downloadHistoryRepo, 'total')
      .mockResolvedValue(toSuccessResult({ historyTotal: 0, hashtagTotal: 0 }))
    const { container, unmount } = render(
      <Popup
        featureSettingsRepo={mockFeatureSettingsRepo}
        downloadHistoryRepo={downloadHistoryRepo}
      />
    )

    await waitFor(() => expect(container).toMatchSnapshot())

    // Check navbar
    const user = userEvent.setup()
    await user.click(screen.getByTestId('navbar-options'))
    expect(runtime.openOptionsPage).toHaveBeenCalled()

    expect(
      screen.queryByRole('button', { name: /Download browsed posts/ })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /Download tasks/ })
    ).not.toBeInTheDocument()

    // Check reaction link.
    expect(screen.getByTestId('reaction-rate')).toHaveAttribute(
      'href',
      withUtm(Links.store, UtmSource.Popup, UtmContent.RateButton)
    )
    expect(screen.getByTestId('reaction-report')).toHaveAttribute(
      'href',
      Links.issues
    )

    // Check footbar action
    const footerActionChangelog = screen.getByTestId('footer-action-changelog')
    await act(async () => {
      await user.hover(footerActionChangelog)
      await user.click(footerActionChangelog)
    })
    expect(tabs.create).toHaveBeenLastCalledWith({
      active: true,
      url: Links.changelog,
    })
    expect(screen.getByTestId('footer-info')).toHaveTextContent(
      new RegExp('changelog', 'i')
    )

    const footerActionKofi = screen.getByTestId('footer-action-kofi')
    await act(async () => {
      await user.hover(footerActionKofi)
      await user.click(footerActionKofi)
    })
    expect(tabs.create).toHaveBeenLastCalledWith({
      active: true,
      url: withUtm(Links.koFi, UtmSource.Popup, UtmContent.SupportButton),
    })
    expect(screen.getByTestId('footer-info')).toHaveTextContent(
      new RegExp('coffee', 'i')
    )

    const footerActionGithub = screen.getByTestId('footer-action-github')
    await act(async () => {
      await user.hover(footerActionGithub)
      await user.click(footerActionGithub)
    })

    expect(tabs.create).toHaveBeenLastCalledWith({
      active: true,
      url: Links.github,
    })
    expect(screen.getByTestId('footer-info')).toHaveTextContent(
      new RegExp('github', 'i')
    )

    unmount()

    expect(storage.onChanged.removeListener).toHaveBeenCalled()
  })

  it('counts imported posts once even when a backup is imported again', async () => {
    const downloadHistoryRepo = new IDBDownloadHistoryRepository(downloadIDB)
    const portableRepo = new IDBPortableDownloadHistoryRepository(downloadIDB)
    const [existing, imported] = [
      generateDownloadHistory(),
      generateDownloadHistory(),
    ]
    const storageSet = jest
      .spyOn(storage.local, 'set')
      .mockImplementation(async changes => {
        emitStorageChange(
          Object.fromEntries(
            Object.entries(changes).map(([key, newValue]) => [
              key,
              { newValue },
            ])
          )
        )
      })

    try {
      expect(await downloadHistoryRepo.save(existing)).toBeUndefined()
      render(
        <Popup
          featureSettingsRepo={mockFeatureSettingsRepo}
          downloadHistoryRepo={downloadHistoryRepo}
        />
      )
      expect(await screen.findByText('1')).toBeInTheDocument()

      await act(async () => {
        expect(await portableRepo.import([existing, imported])).toBeUndefined()
      })
      expect(await screen.findByText('2')).toBeInTheDocument()

      await act(async () => {
        expect(await portableRepo.import([existing, imported])).toBeUndefined()
      })
      expect(await screen.findByText('2')).toBeInTheDocument()
    } finally {
      await act(async () => {
        await downloadHistoryRepo.clear()
      })
      storageSet.mockRestore()
    }
  })
})
