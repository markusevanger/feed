import { UserIcon } from '@sanity/icons/User'
import { defineField, defineType } from 'sanity'

export const personType = defineType({
  name: 'person',
  title: 'Person',
  type: 'document',
  icon: UserIcon,
  fields: [
    defineField({
      name: 'name',
      type: 'string',
      validation: (Rule) => Rule.required().error('A name is required'),
    }),
    defineField({
      name: 'instagram',
      title: 'Instagram',
      type: 'string',
      description: 'Handle without the @',
      validation: (Rule) =>
        Rule.regex(/^[a-zA-Z0-9._]{1,30}$/, { name: 'handle' }).error('Just the handle: letters, numbers, . and _, no @'),
    }),
    defineField({
      name: 'website',
      type: 'url',
      validation: (Rule) => Rule.uri({ scheme: ['http', 'https'] }),
    }),
  ],
  preview: {
    select: { title: 'name', instagram: 'instagram' },
    prepare: ({ title, instagram }) => ({ title, subtitle: instagram ? `@${instagram}` : undefined }),
  },
})
