/**
 * The server understood the request and answered with a Subsonic error. Distinct
 * from a transport failure, after which nobody knows whether it was carried out.
 */
export class SubsonicApiError extends Error {
  constructor(message: string, readonly code?: number) {
    super(message);
    this.name = 'SubsonicApiError';
  }
}

/** Credentials, licence or permission: repairable by the user, so worth another try. */
export function isSubsonicAccessError(error: SubsonicApiError): boolean {
  return error.code !== undefined && error.code >= 40 && error.code <= 60;
}

export function isSubsonicNotFoundError(error: SubsonicApiError): boolean {
  return error.code === 70;
}
