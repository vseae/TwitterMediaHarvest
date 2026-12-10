/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 */
import { getText as i18n } from '#libs/i18n'
import { Box, HStack, Icon, IconButton, Text } from '@chakra-ui/react'
import React from 'react'
import { BiChevronLeft, BiChevronRight } from 'react-icons/bi'

interface PageNavigatorProps {
  nextPage: () => void
  prevPage: () => void
  currentPage: number
  totalPages: number
}

export const PageNavigator = (props: PageNavigatorProps) => (
  <HStack>
    <IconButton
      aria-label={i18n('Previous page', 'options:history')}
      icon={
        <Icon
          boxSize={8}
          as={BiChevronLeft}
          _rtl={{ transform: 'scaleX(-1)' }}
        />
      }
      onClick={props.prevPage}
      background={'transparent'}
      data-testid="table-nav-prevPage"
    />
    <Box minW={'8ch'} textAlign={'center'}>
      <Text dir="ltr">{`${props.currentPage} / ${props.totalPages}`}</Text>
    </Box>
    <IconButton
      aria-label={i18n('Next page', 'options:history')}
      icon={
        <Icon
          boxSize={8}
          as={BiChevronRight}
          _rtl={{ transform: 'scaleX(-1)' }}
        />
      }
      onClick={props.nextPage}
      background={'transparent'}
      data-testid="table-nav-nextPage"
    />
  </HStack>
)
