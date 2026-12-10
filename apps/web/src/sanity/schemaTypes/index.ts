import { type SchemaTypeDefinition } from 'sanity'

import { frontpageType } from './frontpageType'
import { personType } from './personType'
import { postType } from './postType'
import { selfHostedImageType, selfHostedVideoType, selfHostedMediaType } from '../plugins/selfHostedMedia'

export const schema: { types: SchemaTypeDefinition[] } = {
  types: [
    frontpageType,
    postType,
    personType,
    selfHostedImageType,
    selfHostedVideoType,
    selfHostedMediaType,
  ],
}
