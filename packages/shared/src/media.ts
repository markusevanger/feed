import type { SelfHostedMedia, UploadResponse } from './types';

type MediaSource = Pick<
  UploadResponse,
  'type' | 'url' | 'width' | 'height' | 'aspectRatio' | 'lqip' | 'exif' | 'location' | 'orientation' | 'thumbnailUrl'
> & { mimeType?: string };

/** Builds the Sanity `selfHostedMedia` array item from a media server upload result. */
export function toSelfHostedMedia(item: MediaSource, key: string): SelfHostedMedia & { _key: string } {
  return item.type === 'image'
    ? {
        _type: 'selfHostedMedia',
        _key: key,
        mediaType: 'image',
        url: item.url,
        width: item.width!,
        height: item.height!,
        aspectRatio: item.aspectRatio!,
        lqip: item.lqip,
        exif: item.exif,
        location: item.location,
      }
    : {
        _type: 'selfHostedMedia',
        _key: key,
        mediaType: 'video',
        url: item.url,
        mimeType: item.mimeType,
        orientation: item.orientation || 'horizontal',
        thumbnailUrl: item.thumbnailUrl,
        lqip: item.lqip,
      };
}
