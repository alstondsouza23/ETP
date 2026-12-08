/**
 * Icon helper types for expo-symbols.
 *
 * expo-symbols requires ios names to be `SFSymbol` (a large string union)
 * and android/web names to be `AndroidSymbol`. When we define icon constants
 * as plain string objects TypeScript cannot verify them against those unions,
 * so we cast them here through a typed helper.
 *
 * Usage:
 *   import { icon } from '@/constants/Icons';
 *   <SymbolView name={icon('house.fill', 'home', 'home')} ... />
 */

import type { SymbolViewProps } from 'expo-symbols';

export type SymbolName = SymbolViewProps['name'];

/**
 * Build a cross-platform symbol name object.
 * The `as` cast is intentional: we cannot enumerate all 4000+ valid symbol
 * names at the call site without sacrificing readability.
 */
export function icon(
  ios: string,
  android: string,
  web: string
): SymbolName {
  return { ios, android, web } as SymbolName;
}
