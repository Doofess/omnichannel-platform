import { compareVersions } from '@omni/api-contract';
import { DomainError } from '@omni/booking-domain';
import type { MiddlewareHandler } from 'hono';
import { toProblem } from './problem.js';

/**
 * Minimum Windows app version (D364). When `min` is set and the request names its version in `x-desktop-version`, a
 * version below `min` (or one that is not major.minor.patch) answers 426 CLIENT_UPDATE_REQUIRED. A request without the
 * header (Android, tools) and a server without a minimum are never blocked.
 */
export function clientVersionMiddleware(min: string | undefined): MiddlewareHandler {
  return async (c, next) => {
    const sent = c.req.header('x-desktop-version');
    if (min === undefined || sent === undefined) {
      await next();
      return;
    }
    let tooOld: boolean;
    try {
      tooOld = compareVersions(sent, min) < 0;
    } catch (err) {
      if (!(err instanceof RangeError)) throw err;
      tooOld = true;
    }
    if (!tooOld) {
      await next();
      return;
    }
    const res = toProblem(new DomainError('CLIENT_UPDATE_REQUIRED'), c.get('requestId') as string);
    return res;
  };
}
