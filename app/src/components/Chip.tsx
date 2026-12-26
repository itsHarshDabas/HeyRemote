import { View } from 'react-native';

import type { Who } from '../lib/agents';
import { shade } from '../lib/color';
import { Icon } from '../theme';

/** The agent's icon on a small disc in its color. */
export function Chip({ who, size = 24, style }: { who: Pick<Who, 'color' | 'icon' | 'available'>; size?: number; style?: object }) {
  return (
    <View style={[{ width: size, height: size, borderRadius: size / 2, alignItems: 'center', justifyContent: 'center',
                    backgroundColor: who.available ? shade(who.color, 0.62) : '#8a8580' }, style]}>
      <Icon name={who.icon} size={size * 0.62} color="#ffffff" />
    </View>
  );
}
