import type { CollectorPlatform } from './collector-types';

export const COLLECTOR_DESKTOP_DOWNLOADS: Record<CollectorPlatform, string> = {
  windows:
    'https://github.com/zweixin798/Self-serve-Product-selection-workbench/releases/download/collector-desktop-v1.1.0/selection-collector-windows.zip',
  mac:
    'https://github.com/zweixin798/Self-serve-Product-selection-workbench/releases/download/collector-desktop-v1.1.0/selection-collector-macos.zip',
};

export function initialCollectorPlatform(
  saved: CollectorPlatform | undefined,
  computer: Pick<Navigator, 'platform' | 'userAgent'>,
): CollectorPlatform {
  if (saved) return saved;
  return /windows|win32|win64/i.test(`${computer.platform} ${computer.userAgent}`)
    ? 'windows'
    : 'mac';
}
