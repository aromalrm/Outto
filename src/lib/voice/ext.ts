/** Extension for a recording's MIME type (browsers record webm/opus, Safari mp4/aac). */
export function audioExt(type: string) {
  if (/mp4|m4a|aac/.test(type)) return "m4a";
  if (/ogg/.test(type)) return "ogg";
  if (/mpeg|mp3/.test(type)) return "mp3";
  if (/wav/.test(type)) return "wav";
  return "webm";
}
