// One place for the checks that keep user input from becoming ssh/adb options.
export const SSH_TARGET_RE = /^(?!-)[A-Za-z0-9._@:\[\]-]+$/
export const SERIAL_RE = /^(?!-)[A-Za-z0-9._:-]+$/
