import React from 'react';
import { BarChart3, BookOpen, Calendar, FileSearch, Gamepad2, Joystick, Settings, Zap } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import type { ActiveTab } from '../../types/chess';

const ITEMS: { id: ActiveTab; label: string; text: string; icon: React.FC<{ className?: string }> }[] = [
  { id: 'review', label: 'Review a game', text: 'See where a game turned, move by move.', icon: FileSearch },
  { id: 'openings', label: 'Openings', text: 'They move, you answer, you see why.', icon: BookOpen },
  { id: 'train', label: 'Puzzles and lessons', text: 'Puzzles, basics, middlegame plans and your saved mistakes.', icon: Zap },
  { id: 'arcade', label: 'Arcade', text: 'Flip Side, Second Chance and endgames.', icon: Joystick },
  { id: 'playground', label: 'Free board', text: 'Set up any position, alone or with a friend.', icon: Gamepad2 },
  { id: 'stats', label: 'Stats', text: 'All your Chess.com games in numbers.', icon: BarChart3 },
  { id: 'overview', label: 'Overview', text: 'Ratings, latest games, streak and lesson progress.', icon: Calendar },
  { id: 'settings', label: 'Settings', text: 'Board, sound, backup and restore.', icon: Settings },
];

export const MoreView: React.FC = () => {
  const { setActiveTab, nemesisDueCount } = useAppStore();
  return (
    <div className="h-full overflow-y-auto bg-[#161512] p-4 sm:p-6 lg:p-10">
      <div className="max-w-3xl mx-auto space-y-4">
        <h1 className="text-2xl font-extrabold text-white">More</h1>
        <ul className="grid gap-2 sm:grid-cols-2">
          {ITEMS.map(({ id, label, text, icon: Icon }) => (
            <li key={id}>
              <button
                onClick={() => setActiveTab(id)}
                className="w-full h-full text-left rounded-xl p-4 flex items-center gap-4 bg-[#1e1d1a] hover:bg-[#262522] border border-white/[0.07] cursor-pointer transition"
              >
                <Icon className="w-6 h-6 text-[#9ad163] shrink-0" aria-hidden="true" />
                <span>
                  <span className="block text-sm font-extrabold text-white">{label}</span>
                  <span className="block text-[13px] text-zinc-400 leading-snug">
                    {text}
                    {id === 'train' && nemesisDueCount > 0 && ` ${nemesisDueCount} to repeat.`}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
};
