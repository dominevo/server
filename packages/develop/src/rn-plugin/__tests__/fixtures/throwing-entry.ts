export const hostApi = 1

function readTheMeter(value: number): number {
  if (value > 1) throw new Error('the meter is away')
  return value
}

export function askTheMeter(value: number): number {
  return readTheMeter(value) + 1
}

export default askTheMeter
