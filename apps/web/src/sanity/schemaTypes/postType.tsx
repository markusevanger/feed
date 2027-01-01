import React from 'react'
import { DocumentTextIcon } from '@sanity/icons/DocumentText';
import { defineArrayMember, defineField, defineType } from 'sanity'
import BulkMediaUpload from '../plugins/selfHostedMedia/BulkMediaUpload'
import { thumbUrl } from '../plugins/selfHostedMedia/schema'

export const postType = defineType({
  name: 'post',
  title: 'Post',
  type: 'document',
  icon: DocumentTextIcon,
  fields: [
    defineField({
      name: 'title',
      type: 'string',
      validation: (Rule) => Rule.required().error('A title is required'),
    }),
    defineField({
      name: 'slug',
      type: 'slug',
      validation: (Rule) => Rule.required().error('A slug is required'),
      options: {
        source: 'title',
      },
    }),
    defineField({
      name: 'date',
      title: 'Date',
      description: 'The day and time this post is from: decides the day on /live and the order of the feed. Empty: when it was created',
      type: 'datetime',
    }),
    defineField({
      name: 'city',
      title: 'City (live)',
      description: 'Where this post is from, shown on /live, e.g. "Chengdu". Empty: the city we were in on the date',
      type: 'string',
      validation: (Rule) => Rule.max(60),
    }),
    defineField({
      name: 'people',
      title: 'People',
      description: 'Who is in this post',
      type: 'array',
      of: [defineArrayMember({ type: 'reference', to: [{ type: 'person' }] })],
      validation: (Rule) => Rule.unique(),
    }),
    defineField({
      name: 'media',
      title: 'Media',
      type: 'array',
      validation: (Rule) => Rule.min(1).error('At least one media item is required'),
      of: [
        defineArrayMember({
          type: 'selfHostedMedia',
        })
      ],
      components: {
        input: BulkMediaUpload,
      },
    }),
  ],
  preview: {
    select: {
      title: 'title',
      firstMedia: 'media.0',
    },
    prepare({ title, firstMedia }) {
      const imageUrl = firstMedia?.mediaType === 'image' ? firstMedia?.url : undefined;
      return {
        title,
        media: imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={thumbUrl(imageUrl)}
            alt=""
            style={{ width: '100%', height: '100%', objectFit: 'cover' }}
          />
        ) : undefined,
      }
    },
  },
})
