/**
 * Pages the native app opens in a sheet over its own screens (board #65: the human check). The site's cookie banner and
 * pull to refresh stay off them: a sheet has its own close, and these pages load nothing that needs consent.
 */
export const APP_SHEET = /^\/app\//;

export const appSheet = (path: string | null | undefined) => APP_SHEET.test(path ?? "");
