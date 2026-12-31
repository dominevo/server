/** The time, told again when the minute changes, while the person is looking. */
import { useEffect, useState } from 'react'
import { useHostSeen } from '../../dashboards/data/host'

const MINUTE_MS = 60_000

export function useSeenMinute(): number {
  const seen = useHostSeen()
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!seen) return
    let timer: ReturnType<typeof setTimeout>
    const tell = (): void => {
      const moment = Date.now()
      setNow(moment)
      timer = setTimeout(tell, MINUTE_MS - (moment % MINUTE_MS))
    }
    tell()
    return () => clearTimeout(timer)
  }, [seen])
  return now
}
