export type GrokBotTheme = 'cosmic' | 'mint' | 'berry' | 'amber';
export type GrokBotMood = 'happy' | 'thinking' | 'sparkle';

interface GrokBotAvatarProps {
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  theme?: GrokBotTheme;
  mood?: GrokBotMood;
  inheritColor?: boolean;
  className?: string;
}

const SIZE_MAP: Record<NonNullable<GrokBotAvatarProps['size']>, number> = {
  xs: 20,
  sm: 28,
  md: 36,
  lg: 52,
  xl: 72,
};

export const GROK_BOT_THEMES: Array<{ id: GrokBotTheme; label: string; dot: string }> = [
  { id: 'cosmic', label: 'Mặc định', dot: 'bg-zinc-900' },
];

export function GrokBotAvatar({
  size = 'md',
  mood = 'happy',
  inheritColor = false,
  className = '',
}: GrokBotAvatarProps) {
  const px = SIZE_MAP[size];

  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center select-none ${
        inheritColor ? 'text-current' : 'text-zinc-900 dark:text-white'
      } ${mood === 'thinking' ? 'animate-pulse' : ''} ${className}`}
      style={{ width: px, height: px }}
      aria-hidden="true"
    >
      <svg
        viewBox="0 0 64 64"
        width={px}
        height={px}
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        {/* Outer circle */}
        <circle
          cx="32"
          cy="32"
          r="25"
          stroke="currentColor"
          strokeWidth="3.2"
          strokeLinecap="round"
        />

        {/* Two tilted pill/oval eyes shifted slightly upper-right like the reference */}
        <rect
          x="33.5"
          y="16.5"
          width="5.2"
          height="10.2"
          rx="2.6"
          transform="rotate(-22 36.1 21.6)"
          fill="currentColor"
        />
        <rect
          x="44.5"
          y="14"
          width="4.4"
          height="9.2"
          rx="2.2"
          transform="rotate(-22 46.7 18.6)"
          fill="currentColor"
        />

        {/* Left & right smile corner ticks */}
        <path
          d="M15.5 34.5C17.2 33.2 19 32.8 20.5 33.4"
          stroke="currentColor"
          strokeWidth="2.8"
          strokeLinecap="round"
        />
        <path
          d="M47 32.2C48.8 31.8 50.4 32.3 51.6 33.5"
          stroke="currentColor"
          strokeWidth="2.8"
          strokeLinecap="round"
        />

        {/* Wavy/dripping smile curve */}
        <path
          d="M18 33.8C19.5 37.8 20.2 42.6 22.3 42.6C23.8 42.6 24.4 39.8 25.8 40.3C28.8 42.2 33.5 43.2 37.6 42.5C39.2 42.3 40.2 46.8 42.1 46.5C43.9 46.2 44.3 40.5 45.8 40.5C47 40.5 47.3 42.2 48.2 41.6C49.5 40.8 49.8 36 49.6 32.5"
          stroke="currentColor"
          strokeWidth="2.9"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  );
}
