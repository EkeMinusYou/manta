// Provider IDs are single tokens. C1 is valid, C0 and DEL are not.
export function validModelId(id: string): boolean {
  return id.length > 0 && id.length <= 200 && !/\s|(?=\p{ASCII})\p{Cc}/u.test(id)
}
