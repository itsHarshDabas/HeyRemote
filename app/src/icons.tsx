import type { LucideIcon } from 'lucide-react-native';
import { Bolt, Circle, Code, Folder, GitBranch, Info, Lock, Moon, Music, Play, Power, Rocket, Square, Terminal,
  Volume2 } from 'lucide-react-native';

// Icons an action in actions.toml can ask for with `icon = "..."`. Unknown names get Terminal.
export const ACTION_ICONS: Record<string, LucideIcon> = {
  rocket: Rocket, stop: Square, info: Info, lock: Lock, power: Power, music: Music, volume: Volume2, bubble: Circle,
  code: Code, git: GitBranch, moon: Moon, play: Play, folder: Folder, bolt: Bolt, terminal: Terminal,
};

export function actionIcon(name: string): LucideIcon {
  return ACTION_ICONS[name] ?? Terminal;
}
