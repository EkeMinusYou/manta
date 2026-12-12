// C0 and DEL only. C1 controls are valid in provider model ids and error text.
// Use search or replace, since test on a global expression advances lastIndex.
export const ASCII_CONTROLS = /(?=\p{ASCII})\p{Cc}/gu
