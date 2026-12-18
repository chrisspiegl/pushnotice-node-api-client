import { pnotice } from './v1.js'

export { PushNotice, formatError } from './client.js'
export { pnotice, pnotice as chatnotice } from './v1.js'
export type { LegacyOptions } from './v1.js'
export type * from './types.js'

/** @deprecated The 0.3.x v1 function. Use `import { PushNotice } from 'pushnotice'` (API v2). */
export default pnotice
