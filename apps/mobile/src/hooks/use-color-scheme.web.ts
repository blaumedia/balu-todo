import { useSyncExternalStore } from 'react';
import { useColorScheme as useRNColorScheme } from 'react-native';

/**
 * To support static rendering, this value needs to be re-calculated on the client side for web
 */
const noopSubscribe = (): (() => void) => () => {};

export function useColorScheme() {
  // false while hydrating (matches the server render), true on the client afterwards.
  const hasHydrated = useSyncExternalStore(noopSubscribe, () => true, () => false);

  const colorScheme = useRNColorScheme();

  if (hasHydrated) {
    return colorScheme;
  }

  return 'light';
}
