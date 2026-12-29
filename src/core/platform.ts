// Shared by extension pages and the worker. A narrow desktop popup isn't a phone.
const platform = (navigator as Navigator & { userAgentData?: { platform: string } }).userAgentData?.platform
export const isMobile = platform === 'Android' || /\bAndroid\b/i.test(navigator.userAgent)
