import { z } from 'zod'

/** A schema keeps the whole `z` namespace, which is what drags every language of zod along. */
export default z.object({ name: z.string() })
