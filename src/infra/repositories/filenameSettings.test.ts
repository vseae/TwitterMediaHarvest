import { FilenameSetting } from '#domain/valueObjects/filenameSetting'
import { TweetMediaFile } from '#domain/valueObjects/tweetMediaFile'
import { TweetUser } from '#domain/valueObjects/tweetUser'
import PatternToken from '#enums/patternToken'
import { InMemoryStorageProxy } from '#mocks/storageProxy'
import { V4FilenameSettingsRepository } from './filenameSettings'

describe('unit test for v4 filename settings repository', () => {
  it('uses the default filename template and groups downloads by account', async () => {
    const repo = new V4FilenameSettingsRepository(new InMemoryStorageProxy())
    const settings = await repo.get()
    const mediaFile = TweetMediaFile.create({
      type: 'image',
      tweetUser: TweetUser.create({
        userId: '123',
        displayName: 'Tweet User',
        screenName: 'tweetUser',
        isProtected: false,
      }),
      tweetId: '1145141919810',
      tweetContent: 'Example tweet content',
      source: 'https://example.com/image.jpg',
      createdAt: new Date(2222, 1, 2, 12, 5, 38),
      serial: 2,
      hash: 'image-hash',
      ext: '.jpg',
    })

    expect(settings.makeFilename(mediaFile)).toBe(
      'twitter_media_harvest/tweetUser/tweetUser-22220202120538-1145141919810-Example tweet content-02.jpg'
    )
  })

  it('can get default settings', () => {
    const repo = new V4FilenameSettingsRepository(new InMemoryStorageProxy())
    const settings = repo.getDefault()

    expect(settings).toBeDefined()
  })

  it('keeps saved filename and directory preferences', async () => {
    const repo = new V4FilenameSettingsRepository(new InMemoryStorageProxy())
    const settings = repo.getDefault()
    const customSettings = {
      directory: 'kappa',
      noSubDirectory: true,
      fileAggregation: false,
      filenamePattern: [PatternToken.TweetId, PatternToken.Serial],
    }

    await repo.save(
      new FilenameSetting({
        ...settings.mapBy(props => props),
        ...customSettings,
      })
    )
    const fetchedSettings = await repo.get()

    expect(fetchedSettings.mapBy(props => props)).toMatchObject(customSettings)
  })

  it('can reset settings to default', async () => {
    const repo = new V4FilenameSettingsRepository(new InMemoryStorageProxy())
    const defaultSettings = repo.getDefault()

    await repo.save(
      new FilenameSetting({
        ...defaultSettings.mapBy(props => props),
        directory: 'kappa',
      })
    )
    await repo.reset()
    const fetchedSettings = await repo.get()

    expect(fetchedSettings.is(defaultSettings)).toBeTruthy()
  })
})
