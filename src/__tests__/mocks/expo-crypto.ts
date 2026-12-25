import { randomBytes } from 'crypto';
export function getRandomBytes(n: number): Uint8Array { return new Uint8Array(randomBytes(n)); }
export default { getRandomBytes };
