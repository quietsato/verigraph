// Server-managed uploads are the only relative URLs allowed on a decision option.
export function isUploadedImage(value: unknown): value is string {
  return typeof value === 'string' && /^\/api\/assets\/[A-Za-z0-9_-]+\.(png|jpe?g|webp|gif)$/i.test(value);
}

export function isOptionImage(url: string): boolean {
  if (isUploadedImage(url)) return true;
  try {
    const source = new URL(url);
    return ['http:', 'https:'].includes(source.protocol) && /\.(png|jpe?g|webp|gif)$/i.test(source.pathname);
  } catch {
    return false;
  }
}
