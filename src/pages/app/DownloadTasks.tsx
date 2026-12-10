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
import { requestDownloadTasks } from '#libs/webExtMessage/messages/downloadTasks'
import { PageNavigator } from '#pages/components/PageNavigator'
import {
  Alert,
  AlertIcon,
  Badge,
  Box,
  Button,
  Flex,
  Heading,
  Link,
  Progress,
  Spinner,
  Stack,
  StackDivider,
  Text,
} from '@chakra-ui/react'
import React, { useEffect, useState } from 'react'

const completedPageSize = 20

const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : String(error)

const isCompleted = (group: DownloadTaskGroupView) =>
  group.files.length > 0 &&
  group.files.every(file => file.state === 'complete') &&
  group.preparationFailures.length === 0 &&
  (!group.preparation ||
    group.preparation.processed === group.preparation.total)

export function DownloadTasks({ completed = false }: { completed?: boolean }) {
  const [groups, setGroups] = useState<DownloadTaskGroupView[]>()
  const [page, setPage] = useState(1)
  const [loadError, setLoadError] = useState('')
  const [controlError, setControlError] = useState('')
  const [busy, setBusy] = useState<string>()
  const [lookupRetryAt, setLookupRetryAt] = useState<number>()

  useEffect(() => {
    let mounted = true
    let timer: ReturnType<typeof setTimeout>
    async function refresh() {
      if (!document.hidden) {
        try {
          const { groups, lookupRetryAt } = await requestDownloadTasks(
            'list',
            {}
          )
          if (mounted) {
            setGroups(groups)
            setLookupRetryAt(lookupRetryAt)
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

  async function control(id: string, action: DownloadTaskControl | 'lookup') {
    setBusy(id)
    setControlError('')
    try {
      if (action === 'lookup') await requestDownloadTasks('lookup', { id })
      else await requestDownloadTasks('control', { id, action })
      const { groups, lookupRetryAt } = await requestDownloadTasks('list', {})
      setGroups(groups)
      setLookupRetryAt(lookupRetryAt)
    } catch (error) {
      setControlError(errorMessage(error))
    } finally {
      setBusy(undefined)
    }
  }

  const matchingGroups = groups?.filter(
    group => isCompleted(group) === completed
  )
  const totalPages = Math.max(
    1,
    Math.ceil((matchingGroups?.length ?? 0) / completedPageSize)
  )
  const currentPage = Math.min(page, totalPages)
  const pageStart = (currentPage - 1) * completedPageSize
  const visibleGroups = completed
    ? matchingGroups?.slice(pageStart, pageStart + completedPageSize)
    : matchingGroups

  return (
    <Stack spacing={4}>
      {loadError && <ErrorAlert message={loadError} />}
      {controlError && <ErrorAlert message={controlError} />}
      {!groups && !loadError && <Loading />}
      {visibleGroups?.length === 0 && (
        <Empty>{i18n('No download tasks yet.', 'downloadTasks')}</Empty>
      )}
      {completed && totalPages > 1 && (
        <PageNavigator
          currentPage={currentPage}
          totalPages={totalPages}
          prevPage={() => setPage(Math.max(1, currentPage - 1))}
          nextPage={() => setPage(Math.min(totalPages, currentPage + 1))}
        />
      )}
      {visibleGroups?.map(group => (
        <TaskGroup
          key={group.id}
          group={group}
          busy={busy !== undefined}
          lookupRetryAt={lookupRetryAt}
          onControl={action => void control(group.id, action)}
        />
      ))}
    </Stack>
  )
}

function TaskGroup({
  group,
  busy,
  lookupRetryAt,
  onControl,
}: {
  group: DownloadTaskGroupView
  busy: boolean
  lookupRetryAt?: number
  onControl: (action: DownloadTaskControl | 'lookup') => void
}) {
  const completed = group.files.filter(file => file.state === 'complete').length
  const hasFailed = group.files.some(file => file.state === 'failed')
  const isActive = group.files.some(file => file.state === 'downloading')
  const preparation =
    group.preparation && group.preparation.processed < group.preparation.total
      ? group.preparation
      : undefined
  const pendingLookup = !preparation?.running
    ? (preparation?.pendingLookup ?? 0)
    : 0
  const canPause =
    isActive ||
    (!group.paused &&
      ((preparation && (preparation.running ?? !preparation.interrupted)) ||
        group.files.some(file => file.state === 'queued')))
  const canResume =
    group.paused ||
    group.files.some(file => file.canResume && file.state !== 'downloading')
  const single = group.kind === 'single' && group.files[0]

  return (
    <Stack borderWidth="1px" borderRadius="md" p={4} spacing={3}>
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
      {pendingLookup > 0 ? (
        <Flex gap={2} align="center" wrap="wrap">
          <Text fontSize="sm" role="status">
            {lookupRetryAt
              ? i18n(
                  'X limited post lookup. Try again after {{time}}.',
                  'downloadTasks',
                  {
                    time: new Date(lookupRetryAt).toLocaleString(),
                  }
                )
              : i18n(
                  'Posts still needing lookup ({{count}})',
                  'downloadTasks',
                  {
                    count: String(pendingLookup),
                  }
                )}
          </Text>
          <Button
            size="sm"
            variant="outline"
            isDisabled={busy || lookupRetryAt !== undefined}
            onClick={() => onControl('lookup')}
          >
            {i18n('Continue post lookup', 'downloadTasks')}
          </Button>
        </Flex>
      ) : (
        preparation && (
          <Text
            fontSize="sm"
            role="status"
            color={preparation.interrupted ? 'red.300' : undefined}
          >
            {i18n('Preparing files', 'downloadTasks')} · {preparation.processed}
            /{preparation.total}
            {preparation.interrupted
              ? ' · ' + i18n('Failed', 'downloadTasks')
              : ''}
          </Text>
        )
      )}
      <Box as="details" open={group.kind === 'single' || undefined}>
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
