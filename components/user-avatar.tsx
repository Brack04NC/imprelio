import { BriefcaseBusiness, Building2, ClipboardList, HardHat, Shield, Truck, UserRound } from 'lucide-react';
import type { MemberProfileIcon } from '@/lib/member-profile';

const icons = {
  user: UserRound,
  'hard-hat': HardHat,
  briefcase: BriefcaseBusiness,
  building: Building2,
  truck: Truck,
  clipboard: ClipboardList,
  shield: Shield,
};

export function UserAvatar({ name = '', icon = 'initials', className }: {
  name?: string; icon?: MemberProfileIcon | null; className?: string;
}) {
  const symbol = icon ?? 'initials';
  const Icon = symbol !== 'initials' && Object.hasOwn(icons, symbol) ? icons[symbol] : undefined;
  const initials = name.trim().split(/[\s._-]+/u).filter(Boolean).slice(0, 2)
    .map(part => Array.from(part)[0].toLocaleUpperCase('it')).join('') || 'IM';

  return <span aria-hidden="true" data-profile-icon={Icon ? symbol : 'initials'} className={className ? `avatar ${className}` : 'avatar'}>
    {Icon ? <Icon size={18} aria-hidden="true"/> : initials}
  </span>;
}
