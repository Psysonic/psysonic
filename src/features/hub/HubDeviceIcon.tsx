import { Cast, Globe, Monitor, Smartphone, Tv, type LucideIcon, type LucideProps } from 'lucide-react';
import type { HubDevice } from './hubStore';

const KIND_ICON: Record<HubDevice['kind'], LucideIcon> = {
  desktop: Monitor,
  phone: Smartphone,
  tv: Tv,
  web: Globe,
};

type Props = LucideProps & {
  device: { kind: string; castFrom?: string };
  /** Show a Cast receiver with the Cast icon (the Play on list does; the others show its kind). */
  cast?: boolean;
};

/**
 * The icon of a hub device in every device list. An unknown kind (a device that reached a list
 * without passing the message reader) falls back to a monitor.
 */
export function HubDeviceIcon({ device, cast = false, ...iconProps }: Props) {
  const Icon = cast && device.castFrom ? Cast : KIND_ICON[device.kind as HubDevice['kind']] ?? Monitor;
  return <Icon {...iconProps} />;
}
