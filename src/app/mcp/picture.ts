import type { StaticImageData } from 'next/image';

/** An imported picture's address and size (a test's import is the address alone). */
export function pictureProps(picture: StaticImageData | string) {
  return typeof picture === 'string' ? { src: picture } : { src: picture.src, width: picture.width, height: picture.height };
}
