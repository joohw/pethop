export const ROOM_ID_PATTERN = /^room_[A-Za-z0-9_-]{20,64}$/;

export function isValidRoomId(value: string): boolean {
  return ROOM_ID_PATTERN.test(value);
}

/**
 * The invitation deep link only ever carries one validated room id. Passwords
 * and connection tickets never belong in a shareable URL.
 */
export function buildRoomDeepLink(roomId: string): string {
  if (!isValidRoomId(roomId)) throw new Error("Invalid room id");
  return `pethop://join?roomId=${encodeURIComponent(roomId)}`;
}
