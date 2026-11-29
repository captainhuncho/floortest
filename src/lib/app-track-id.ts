/**
 * A track id from an app route, read strictly: digits only, no leading zero, at most 12 digits. Anything else
 * ("1e3", "-1", "01", "abc") is 0, which no track has, so it gets the same "Not found" as a missing track.
 */
export const appTrackId = (raw: string) => (/^[1-9]\d{0,11}$/.test(raw) ? Number(raw) : 0);
