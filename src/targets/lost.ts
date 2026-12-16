/**
 * §3.7 "Reconnecting…": silent this long and the TV counts as lost (E-04). One number for every kind of TV and for
 * src/state, which runs the same clock. Time the phone slept does not count. A phone needs up to 25 s for its Wi-Fi address
 * alone after the Wi-Fi was off (A13, 16/12).
 */
export const LOST_MS = 60_000;
