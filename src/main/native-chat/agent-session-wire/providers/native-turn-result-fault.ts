/** Test-only native result fault; only exact env values act, every other value is a no-op. */
export type NativeResultFault = 'cancel' | 'fail'

export function nativeResultFault(env: NodeJS.ProcessEnv = process.env): NativeResultFault | null {
  const value = env.ORCA_TEAM_NATIVE_FAULT
  return value === 'cancel' || value === 'fail' ? value : null
}
