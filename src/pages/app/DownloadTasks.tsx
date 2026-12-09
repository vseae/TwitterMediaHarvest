/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 */
import type {
  DownloadTask,
  DownloadTaskControl,
  DownloadTaskGroupView,
} from '#domain/valueObjects/downloadTask'
import { getText as i18n } from '#libs/i18n'
import {
  type DownloadTaskPreview,
  requestDownloadTasks,
} from '#libs/webExtMessage/messages/downloadTasks'
import {
  Alert,
  AlertIcon,
  Badge,
  Box,
  Button,
  Checkbox,
  Container,
  Flex,
  HStack,
  Heading,
  Image,
  Link,
  Progress,
  Spinner,
  Stack,
  StackDivider,
  Text,
} from '@chakra-ui/react'
import React, { useEffect, useState } from 'react'

const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : String(error)

export function DownloadTasks({ sourceTabId }: { sourceTabId?: number }) {
  const [showPreview, setShowPreview] = useState(sourceTabId !== undefined)
  const [newGroup, setNewGroup] = useState<string>()

  return (
    <Container maxW="64rem" py={{ base: 6, md: 12 }}>
      <Stack spacing={6}>
        <Flex align="center" justify="space-between" gap={3} wrap="wrap">
          <Heading as="h1" size="lg">
            {showPreview
              ? i18n('Download browsed posts', 'downloadTasks')
              : i18n('Download tasks', 'downloadTasks')}
          </Heading>
          {showPreview && (
            <Button variant="outline" onClick={() => setShowPreview(false)}>
              {i18n('Download tasks', 'downloadTasks')}
            </Button>
          )}
        </Flex>
        {showPreview && sourceTabId !== undefined ? (
          <BatchPreview
            tabId={sourceTabId}
            onQueued={id => {
              setNewGroup(id)
              setShowPreview(false)
            }}
          />
        ) : (
          <TaskList newGroup={newGroup} />
        )}
      </Stack>
    </Container>
  )
}

function BatchPreview({
  tabId,
  onQueued,
}: {
  tabId: number
  onQueued: (id: string) => void
}) {
  const [preview, setPreview] = useState<DownloadTaskPreview>()
  const [selection, setSelection] = useState<Set<string>>(() => new Set())
  const [error, setError] = useState('')
  const [preparing, setPreparing] = useState(false)

  useEffect(() => {
    let mounted = true
    requestDownloadTasks('preview', { tabId }).then(
      data => {
        if (!mounted) return
        setPreview(data)
        setSelection(
          new Set(
            data.posts
              .filter(post => !post.hasHistory)
              .map(post => post.tweetId)
          )
        )
      },
      error => {
        if (mounted) setError(errorMessage(error))
      }
    )
    return () => {
      mounted = false
    }
  }, [tabId])

  async function start() {
    if (!preview || !selection.size) return
    setError('')
    setPreparing(true)
    try {
      const { id } = await requestDownloadTasks('start', {
        tabId,
        page: preview.page,
        postIds: [...selection],
      })
      onQueued(id)
    } catch (error) {
      setError(errorMessage(error))
    } finally {
      setPreparing(false)
    }
  }

  if (!preview) return error ? <ErrorAlert message={error} /> : <Loading />
  if (!preview.supported)
    return (
      <Empty>
        {i18n(
          'Open an X timeline, search, bookmarks, or a profile to collect media posts.',
          'downloadTasks'
        )}
      </Empty>
    )
  if (!preview.posts.length)
    return (
      <Empty>
        {i18n(
          'No media posts have been loaded on this page yet.',
          'downloadTasks'
        )}
      </Empty>
    )

  const allSelected = selection.size === preview.posts.length
  return (
    <Stack spacing={4}>
      {error && <ErrorAlert message={error} />}
      <Flex align="center" gap={3} justify="space-between" wrap="wrap">
        <Checkbox
          isChecked={allSelected}
          isIndeterminate={selection.size > 0 && !allSelected}
          isDisabled={preparing}
          onChange={event =>
            setSelection(
              new Set(
                event.target.checked
                  ? preview.posts.map(post => post.tweetId)
                  : []
              )
            )
          }
        >
          {i18n('Select all posts', 'downloadTasks')}
        </Checkbox>
        <HStack gap={3}>
          <Text fontSize="sm" aria-live="polite">
            {i18n('{{count}} selected', 'downloadTasks', {
              count: String(selection.size),
            })}
          </Text>
          <Button
            colorScheme="teal"
            isDisabled={!selection.size}
            isLoading={preparing}
            loadingText={i18n('Preparing files', 'downloadTasks')}
            onClick={() => void start()}
          >
            {i18n('Start download', 'downloadTasks')}
          </Button>
        </HStack>
      </Flex>
      <Stack
        spacing={0}
        borderWidth="1px"
        borderRadius="md"
        divider={<StackDivider />}
      >
        {preview.posts.map(post => (
          <Flex key={post.tweetId} align="center" px={4} py={3} gap={3}>
            <Checkbox
              aria-label={`@${post.screenName} · ${post.tweetId}`}
              isDisabled={preparing}
              isChecked={selection.has(post.tweetId)}
              onChange={event => {
                const checked = event.target.checked
                setSelection(current => {
                  const next = new Set(current)
                  if (checked) next.add(post.tweetId)
                  else next.delete(post.tweetId)
                  return next
                })
              }}
            />
            {post.thumbnail && (
              <Image
                src={post.thumbnail}
                alt=""
                loading="lazy"
                boxSize="3rem"
                borderRadius="sm"
                objectFit="cover"
              />
            )}
            <Box flex="1" minW={0}>
              <Link
                href={`https://x.com/${post.screenName}/status/${post.tweetId}`}
                isExternal
                fontWeight="semibold"
              >
                @{post.screenName}{' '}
                <Text as="span" opacity={0.65} fontSize="sm">
                  · {post.tweetId}
                </Text>
              </Link>
              {post.excerpt && (
                <Text fontSize="sm" noOfLines={2}>
                  {post.excerpt}
                </Text>
              )}
            </Box>
            {post.hasHistory && (
              <Badge colorScheme="orange">
                {i18n('Has download history', 'downloadTasks')}
              </Badge>
            )}
          </Flex>
        ))}
      </Stack>
    </Stack>
  )
}

function TaskList({ newGroup }: { newGroup?: string }) {
  const [groups, setGroups] = useState<DownloadTaskGroupView[]>()
  const [loadError, setLoadError] = useState('')
  const [controlError, setControlError] = useState('')
  const [busy, setBusy] = useState<string>()

  useEffect(() => {
    let mounted = true
    let timer: ReturnType<typeof setTimeout>
    async function refresh() {
      if (!document.hidden) {
        try {
          const { groups } = await requestDownloadTasks('list', {})
          if (mounted) {
            setGroups(groups)
            setLoadError('')
          }
        } catch (error) {
          if (mounted) setLoadError(errorMessage(error))
        }
      }
      if (mounted) timer = setTimeout(() => void refresh(), 1500)
    }
    void refresh()
    return () => {
      mounted = false
      clearTimeout(timer)
    }
  }, [])

  async function control(id: string, action: DownloadTaskControl) {
    setBusy(id)
    setControlError('')
    try {
      await requestDownloadTasks('control', { id, action })
      const { groups } = await requestDownloadTasks('list', {})
      setGroups(groups)
    } catch (error) {
      setControlError(errorMessage(error))
    } finally {
      setBusy(undefined)
    }
  }

  return (
    <Stack spacing={4}>
      {newGroup && (
        <Alert status="info" borderRadius="md">
          <AlertIcon />
          {i18n(
            'The batch is saved. You can close the X tab.',
            'downloadTasks'
          )}
        </Alert>
      )}
      {loadError && <ErrorAlert message={loadError} />}
      {controlError && <ErrorAlert message={controlError} />}
      {!groups && !loadError && <Loading />}
      {groups?.length === 0 && (
        <Empty>{i18n('No download tasks yet.', 'downloadTasks')}</Empty>
      )}
      {groups?.map(group => (
        <TaskGroup
          key={group.id}
          group={group}
          busy={busy !== undefined}
          highlighted={newGroup === group.id}
          onControl={action => void control(group.id, action)}
        />
      ))}
    </Stack>
  )
}

function TaskGroup({
  group,
  busy,
  highlighted,
  onControl,
}: {
  group: DownloadTaskGroupView
  busy: boolean
  highlighted: boolean
  onControl: (action: DownloadTaskControl) => void
}) {
  const completed = group.files.filter(file => file.state === 'complete').length
  const hasFailed = group.files.some(file => file.state === 'failed')
  const isActive = group.files.some(file => file.state === 'downloading')
  const canPause =
    isActive ||
    (!group.paused && group.files.some(file => file.state === 'queued'))
  const canResume =
    group.paused ||
    group.files.some(file => file.canResume && file.state !== 'downloading')
  const single = group.kind === 'single' && group.files[0]

  return (
    <Stack
      borderWidth="1px"
      borderColor={highlighted ? 'teal.500' : undefined}
      borderRadius="md"
      p={4}
      spacing={3}
    >
      <Flex gap={3} align="center" justify="space-between" wrap="wrap">
        <Box>
          <Heading as="h2" size="sm">
            {single
              ? `@${single.post.screenName} · ${single.post.tweetId}`
              : i18n('Download batch', 'downloadTasks')}
          </Heading>
          <Text fontSize="sm" opacity={0.8}>
            <time dateTime={new Date(group.createdAt).toISOString()}>
              {new Date(group.createdAt).toLocaleString()}
            </time>
          </Text>
        </Box>
        <Flex gap={2} wrap="wrap" align="center">
          {group.paused && <Badge>{i18n('Paused', 'downloadTasks')}</Badge>}
          {canPause && (
            <Button
              size="sm"
              isDisabled={busy}
              onClick={() => onControl('pause')}
            >
              {i18n('Pause', 'downloadTasks')}
            </Button>
          )}
          {canResume && (
            <Button
              size="sm"
              isDisabled={busy}
              onClick={() => onControl('resume')}
            >
              {i18n('Resume', 'downloadTasks')}
            </Button>
          )}
          {hasFailed && (
            <Button
              size="sm"
              variant="outline"
              isDisabled={busy}
              onClick={() => onControl('retry')}
            >
              {i18n('Retry failed files', 'downloadTasks')}
            </Button>
          )}
        </Flex>
      </Flex>
      <Box
        as="details"
        open={highlighted || group.kind === 'single' || undefined}
      >
        <Box as="summary" cursor="pointer" py={1} fontWeight="medium">
          {i18n('{{completed}} of {{total}} files complete', 'downloadTasks', {
            completed: String(completed),
            total: String(group.files.length),
          })}
          {group.preparationFailures.length > 0 && (
            <Badge ml={2} colorScheme="red">
              {i18n('{{count}} posts could not be prepared', 'downloadTasks', {
                count: String(group.preparationFailures.length),
              })}
            </Badge>
          )}
        </Box>
        <Stack spacing={0} pt={2} divider={<StackDivider />}>
          {group.files.map(file => (
            <TaskFile key={file.id} file={file} />
          ))}
          {group.preparationFailures.map(({ post, error }) => (
            <Box key={post.tweetId} py={2}>
              <Link
                href={`https://x.com/${post.screenName}/status/${post.tweetId}`}
                isExternal
              >
                @{post.screenName} · {post.tweetId}
              </Link>
              <Text fontSize="sm" color="red.300">
                {error}
              </Text>
            </Box>
          ))}
        </Stack>
      </Box>
    </Stack>
  )
}

function TaskFile({ file }: { file: DownloadTask }) {
  const labels = {
    queued: i18n('Queued', 'downloadTasks'),
    submitting: i18n('Submitting', 'downloadTasks'),
    downloading: i18n('Downloading', 'downloadTasks'),
    paused: i18n('Paused', 'downloadTasks'),
    complete: i18n('Complete', 'downloadTasks'),
    failed: i18n('Failed', 'downloadTasks'),
    'sent-to-aria2': i18n('Sent to Aria2', 'downloadTasks'),
  }
  const isDownloading = file.state === 'downloading'
  const percent =
    file.totalBytes && file.totalBytes > 0
      ? Math.min(
          100,
          Math.round((100 * (file.bytesReceived ?? 0)) / file.totalBytes)
        )
      : undefined
  return (
    <Stack py={2} spacing={1}>
      <Flex gap={2} align="center" justify="space-between">
        <Text fontSize="sm" overflowWrap="anywhere">
          {file.filename}
        </Text>
        <Badge
          colorScheme={
            file.state === 'failed'
              ? 'red'
              : file.state === 'complete'
                ? 'green'
                : undefined
          }
        >
          {labels[file.state]}{' '}
          {isDownloading && percent !== undefined ? `${percent}%` : ''}
        </Badge>
      </Flex>
      {isDownloading && (
        <Progress
          aria-label={file.filename}
          size="xs"
          colorScheme="teal"
          value={percent}
          isIndeterminate={percent === undefined}
        />
      )}
      {file.error && (
        <Text fontSize="sm" color="red.300">
          {file.error}
        </Text>
      )}
    </Stack>
  )
}

const Empty = ({ children }: { children: string }) => (
  <Text borderWidth="1px" borderRadius="md" p={5}>
    {children}
  </Text>
)

const Loading = () => (
  <Spinner label={i18n('Loading download tasks', 'downloadTasks')} />
)

const ErrorAlert = ({ message }: { message: string }) => (
  <Alert status="error" borderRadius="md">
    <AlertIcon />
    {message}
  </Alert>
)
