import type { OwnReasons } from '../components/request-failure.js';

export const TOO_MANY_ATTEMPTS = 'Too many attempts were made. Wait before the next one.';

export const WHEN_TOO_MANY: OwnReasons = { busy: TOO_MANY_ATTEMPTS };
