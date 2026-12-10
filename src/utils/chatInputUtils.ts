import type React from 'react';

const MOBILE_UA_REGEX =
  /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i;

/**
 * Pure helper to determine whether the current environment uses a mobile/touch virtual keyboard.
 * Accepts optional overrides for deterministic unit testing.
 */
export function isMobileKeyboardDevice(opts?: {
  userAgent?: string;
  coarsePointer?: boolean;
  innerWidth?: number;
}): boolean {
  const ua =
    opts?.userAgent !== undefined
      ? opts.userAgent
      : typeof navigator !== 'undefined'
      ? navigator.userAgent || ''
      : '';

  if (MOBILE_UA_REGEX.test(ua)) {
    return true;
  }

  const coarse =
    opts?.coarsePointer !== undefined
      ? opts.coarsePointer
      : typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(pointer: coarse)').matches
      : false;

  const width =
    opts?.innerWidth !== undefined
      ? opts.innerWidth
      : typeof window !== 'undefined'
      ? window.innerWidth
      : 1280;

  return coarse && width <= 1024;
}

/**
 * Determines whether pressing a key in an AI chat composer should submit the message.
 * - On mobile keyboards: Enter/Return ALWAYS inserts a newline (never auto-sends).
 *   Users explicitly tap the Send button.
 * - On desktop keyboards: Enter sends; Shift+Enter inserts a newline.
 * - While IME composing: never sends.
 */
export function shouldSubmitChatOnKeyDown(
  e: Pick<React.KeyboardEvent<HTMLTextAreaElement>, 'key' | 'shiftKey'> & {
    nativeEvent?: { isComposing?: boolean };
  },
  mobileOverride?: boolean
): boolean {
  if (e.nativeEvent?.isComposing) return false;
  if (e.key !== 'Enter') return false;
  if (e.shiftKey) return false;
  const isMobile =
    mobileOverride !== undefined ? mobileOverride : isMobileKeyboardDevice();
  if (isMobile) return false;
  return true;
}

/**
 * Smoothly auto-expands a chat <textarea> to fit multiline content up to maxHeightPx,
 * then enables internal vertical scrolling.
 */
export function autoResizeTextarea(
  el: HTMLTextAreaElement | null,
  maxHeightPx = 160
): void {
  if (!el) return;
  el.style.height = 'auto';
  const nextHeight = Math.min(el.scrollHeight, maxHeightPx);
  el.style.height = `${nextHeight}px`;
}
