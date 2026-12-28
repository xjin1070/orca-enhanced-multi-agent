import { expect, it } from 'vitest'
import { nativeResultFault, type NativeResultFault } from './native-turn-result-fault'

it.each<{ value: string | undefined; expected: NativeResultFault | null }>([
  { value: undefined, expected: null },
  { value: '', expected: null },
  { value: 'withhold-completion', expected: null },
  { value: 'CANCEL', expected: null },
  { value: 'true', expected: null },
  { value: 'cancel ', expected: null },
  { value: 'cancel', expected: 'cancel' },
  { value: 'fail', expected: 'fail' }
])(`maps $value to $expected`, ({ value, expected }) => {
  expect(nativeResultFault(value === undefined ? {} : { ORCA_TEAM_NATIVE_FAULT: value })).toBe(
    expected
  )
})
